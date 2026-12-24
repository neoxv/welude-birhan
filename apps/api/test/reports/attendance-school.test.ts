import type { SchoolAttendance } from '@wbssms/shared/attendance-reports';
import { setTimeout } from 'node:timers/promises';
import pg from 'pg';
import { describe, expect } from 'vitest';
import type { SessionDetails } from '@wbssms/shared/attendance';
import {
  checkIn,
  closeSession,
  correct,
  createProgram,
  createSession,
  enterLater,
  enterPerson,
  openSession,
} from '../support/attendance.ts';
import { hold, numbers, sessionsOf, summaryOf } from '../support/attendance-reports.ts';
import { untilWaiting } from '../support/audit.ts';
import type { TestClient, TestResponse } from '../support/client.ts';
import { leave, record, signInAsHrHead } from '../support/decisions.ts';
import { HONORARY_FORM, PERMANENT_FORM, registerMember } from '../support/membership.ts';
import { join } from '../support/merging.ts';
import { bornOn, register, YONAS } from '../support/people.ts';
import { queryAsOwner } from '../support/postgres.ts';
import { inflated, readWorkbook, saved } from '../support/reports.ts';
import { ADULTS } from '../support/settings.ts';
import { startTestSystem, type TestSystem } from '../support/system.ts';
import { test } from '../support/test.ts';
import { signInWith, YOUTH } from '../support/users.ts';

/** What whoever may not see names is told, such as an Auditor. */

const totals = async (browser: TestClient, year = 2019) =>
  (await browser.get(`/api/reports/school/attendance?year=${year}`)).body as SchoolAttendance;
/** `[sessions, came, didNotCome, visits]` of the month that begins on this day. */
const month = ({ months }: SchoolAttendance, from: string) => {
  const found = months.find((one) => one.from === from);
  return found && [found.sessions, found.came, found.didNotCome, found.visits];
};
const TAHSAS = '2026-12-10';
const TIR = '2027-01-09';
const refusal = ({ status, body }: TestResponse) => [status, body?.code];
const setLockingDays = async (system: TestSystem, lockingDays: number) => {
  const administrator = await system.signInAsAdministrator();
  expect((await administrator.patch('/api/settings/thresholds', { lockingDays })).status).toBe(200);
};
/** Tahsas as the report of an officer adds it up, who is told names: the same four numbers. */
async function reported(system: TestSystem) {
  const officer = await signInWith(system, { role: 'hr_officer' });
  const { sessions, total } = await summaryOf(officer, { from: TAHSAS, to: '2027-01-08' });
  return [sessions, total.present + total.late, total.excused + total.absent, total.visits];
}

/** Tahsas as an Auditor finds it at this moment, after the jobs of the night, and what is not ready. */
async function afterNight(system: TestSystem, now: string) {
  system.clock.set(now);
  await system.runDailyJobs();
  const answer = await totals(await signInWith(system, { role: 'auditor' }));
  return { shown: month(answer, TAHSAS), waits: answer.waiting.map(({ from }) => from) };
}

/** Ten in Youth, of whom one is On Leave, and a guest. Two in Adults: the HR Head and Dawit. */
async function school(system: TestSystem) {
  const officer = await signInWith(system, { role: 'hr_officer' });
  const youth: string[] = [];
  for (let count = 0; count < 9; count += 1) youth.push(await register(officer, YONAS));
  const away = (await registerMember(officer, YONAS, PERMANENT_FORM)).id;
  const guest = (await registerMember(officer, YONAS, HONORARY_FORM)).id;
  const dawit = await register(officer, { ...bornOn(YONAS, '1980-01-01'), givenName: 'Dawit' });
  await record(await signInAsHrHead(system), away, leave('2026-12-20'));
  const lesson = await createProgram(system, 'Youth', [YOUTH]);
  const adults = await createProgram(system, 'Adults', [ADULTS]);
  return { officer, youth, guest, dawit, lesson, adults };
}

test('totals by month: who came, and one number for who did not', async ({ system }) => {
  const { officer, youth, guest, dawit, lesson, adults } = await school(system);
  await hold(system, officer, lesson, '2026-12-20', {
    ...{ present: [...youth.slice(0, 5), guest], late: [youth[5]!] },
  });
  await hold(system, officer, lesson, '2026-12-27', { present: youth });
  await hold(system, officer, adults, '2027-01-10', { present: [dawit] });
  system.clock.set('2027-02-20T09:00:00Z');
  await system.runDailyJobs();
  const auditor = await signInWith(system, { role: 'auditor' });

  const answer = await totals(auditor);
  // 6 and 9 came; 4 and 1 did not, of whom one was On Leave both times.
  expect(month(answer, TAHSAS)).toEqual([2, 15, 5, 1]);
  // So few were expected in Tir that the number would tell of them.
  expect(month(answer, TIR)).toEqual([1, 1, null, 0]);
  expect(JSON.stringify(answer)).not.toMatch(/excused|absent|rate|person|name/i);

  const { file } = await saved(auditor, 'school/attendance', { year: 2019, format: 'xlsx' });
  const [sheet] = await readWorkbook(file);
  expect(sheet!.rows).toEqual([
    ['Month', 'Sessions', 'Came', 'Did not come', 'Came as a guest'],
    ['1 Meskerem 2019 E.C. to 30 Meskerem 2019 E.C.', 0, 0, 'Too few people', 0],
    ['1 Tikimt 2019 E.C. to 30 Tikimt 2019 E.C.', 0, 0, 'Too few people', 0],
    ['1 Hidar 2019 E.C. to 30 Hidar 2019 E.C.', 0, 0, 'Too few people', 0],
    ['1 Tahsas 2019 E.C. to 30 Tahsas 2019 E.C.', 2, 15, 5, 1],
    ['1 Tir 2019 E.C. to 30 Tir 2019 E.C.', 1, 1, 'Too few people', 0],
    ['Total', 3, 16, 5, 1],
  ]);
  expect(inflated(file)).not.toMatch(/Dawit|Yonas/);
});

test('a month is shown as a whole, once it is over and all its closed Sessions are locked', async ({
  system,
}) => {
  const { officer, youth, lesson, adults } = await school(system);
  await hold(system, officer, lesson, '2026-12-20', { present: youth });
  await hold(system, officer, lesson, '2027-01-04', { present: youth });
  // One person is expected and does not come. Shown one Session after the other, it would tell of him.
  await hold(system, officer, adults, '2027-01-07');

  // The last moment of 30 Tahsas.
  expect(await afterNight(system, '2027-01-08T20:59:00Z')).toEqual({ shown: undefined, waits: [] });
  // The Sessions lock on the 12th and the 15th, and nothing tells of the first.
  for (const now of ['2027-01-08T21:00:00Z', '2027-01-12T09:00:00Z', '2027-01-14T20:59:00Z']) {
    expect(await afterNight(system, now), now).toEqual({ shown: undefined, waits: [TAHSAS] });
  }
  const { file } = await saved(await signInWith(system, { role: 'auditor' }), 'school/attendance', {
    ...{ year: 2019, format: 'xlsx' },
  });
  const [sheet, about] = await readWorkbook(file);
  const tahsas = '1 Tahsas 2019 E.C. to 30 Tahsas 2019 E.C.';
  expect(about!.rows).toContainEqual(['Not shown yet', tahsas]);
  expect(sheet!.rows.map(([first]) => first)).not.toContain(tahsas);

  system.clock.set('2027-01-14T21:00:00Z');
  // It does not depend on when somebody looks.
  const auditor = await signInWith(system, { role: 'auditor' });
  expect(month(await totals(auditor), TAHSAS)).toBeUndefined();
  expect(await afterNight(system, '2027-01-14T21:00:00Z')).toEqual({
    shown: [3, 18, 4, 0],
    waits: [],
  });
});

describe('a month goes by the days until which its Sessions could be corrected when they closed', () => {
  /** Two Sessions in Tahsas, closed on their own days: 20 December, and 4 January with one missing. */
  async function twoSundays(system: TestSystem) {
    const all = await school(system);
    await hold(system, all.officer, all.lesson, '2026-12-20', { present: all.youth });
    const last = await hold(system, all.officer, all.lesson, '2027-01-04', {
      present: all.youth.slice(1),
    });
    return { ...all, last };
  }
  const waiting = { shown: undefined, waits: [TAHSAS] };

  test('a higher setting does not hold the month up', async ({ system }) => {
    await twoSundays(system);
    await setLockingDays(system, 90);

    // The second was closed with seven days, so its last day is 11 January.
    expect(await afterNight(system, '2027-01-11T20:59:00Z')).toEqual(waiting);
    const stored = [2, 17, 3, 0];
    expect(await afterNight(system, '2027-01-11T21:00:00Z')).toEqual({ shown: stored, waits: [] });
    expect(await reported(system)).toEqual(stored);
  });

  test('a lower setting does not store it before the last correction', async ({ system }) => {
    const { youth, last } = await twoSundays(system);
    await setLockingDays(system, 1);

    expect(await afterNight(system, '2027-01-11T20:00:00Z')).toEqual(waiting);
    const officer = await signInWith(system, { role: 'hr_officer' });
    expect((await correct(officer, last, youth[0]!, 'late')).status).toBe(204);
    const stored = [2, 18, 2, 0];
    expect(await afterNight(system, '2027-01-11T21:00:00Z')).toEqual({ shown: stored, waits: [] });
    expect(await reported(system)).toEqual(stored);
  });

  test('a Session that is closed after its last day is counted at once', async ({ system }) => {
    const { officer, youth, lesson } = await twoSundays(system);
    // Left open on 6 January, and closed on the 20th, when the other two are locked.
    system.clock.set('2027-01-06T05:30:00Z');
    const open = await openSession(officer, lesson, { date: '2027-01-06' });
    await checkIn(officer, open, youth[0]!);
    expect(await afterNight(system, '2027-01-20T09:00:00Z')).toEqual(waiting);

    await closeSession(await signInWith(system, { role: 'hr_officer' }), open);

    const stored = [3, 18, 12, 0];
    expect(await afterNight(system, '2027-01-20T09:05:00Z')).toEqual({ shown: stored, waits: [] });
    expect(await reported(system)).toEqual(stored);
  });

  test('a Session that was closed before its day was stored gets it from the setting of that night', async ({
    system,
  }) => {
    const { youth, last } = await twoSundays(system);
    await queryAsOwner(system.database, 'UPDATE attendance.session SET last_day_to_correct = NULL');
    await setLockingDays(system, 10);
    // The night gives it 14 January. A higher setting no longer moves that.
    expect(await afterNight(system, '2027-01-09T09:00:00Z')).toEqual(waiting);
    await setLockingDays(system, 90);

    const officer = await signInWith(system, { role: 'hr_officer' });
    const shown = (await officer.get(`/api/attendance/sessions/${last}`)).body as SessionDetails;
    expect(shown).toMatchObject({ state: 'closed', closing: { lastDayToCorrect: '2027-01-14' } });
    expect(await afterNight(system, '2027-01-14T20:59:00Z')).toEqual(waiting);
    expect((await correct(officer, last, youth[0]!, 'present')).status).toBe(204);
    const stored = [2, 18, 2, 0];
    expect(await afterNight(system, '2027-01-14T21:00:00Z')).toEqual({ shown: stored, waits: [] });
    expect(await reported(system)).toEqual(stored);
  });
});

describe('what an Auditor has seen of a month never changes', () => {
  const before = { shown: [2, 17, 3, 0], waits: [] };
  /** One of the Learners did not come to the first Session, and whoever is On Leave to neither. */
  async function shown(system: TestSystem) {
    const all = await school(system);
    const { officer, youth, lesson } = all;
    const first = await hold(system, officer, lesson, '2026-12-20', { present: youth.slice(1) });
    await hold(system, officer, lesson, '2026-12-27', { present: youth });
    expect(await afterNight(system, '2027-02-20T09:00:00Z')).toEqual(before);
    return { ...all, first };
  }

  test('by a merge', async ({ system }) => {
    const { youth, officer, first } = await shown(system);
    const records = await signInWith(system, { role: 'records_officer' });
    await join(records, { kept: youth[1]!, merged: youth[0]! });
    expect(await afterNight(system, '2027-02-21T09:00:00Z')).toEqual(before);
    // The report of an officer has it at once.
    const { items } = await sessionsOf(officer, { to: '2027-02-20' });
    expect(numbers(items.find(({ id }) => id === first)!)).toEqual([8, 0, 1, 0, 0]);
  });

  test('by a correction, which a higher setting does not allow again', async ({ system }) => {
    const { youth, first } = await shown(system);
    await setLockingDays(system, 90);
    expect(await afterNight(system, '2027-02-21T09:00:00Z')).toEqual(before);
    const officer = await signInWith(system, { role: 'hr_officer' });
    expect(refusal(await correct(officer, first, youth[0]!, 'present'))).toEqual([
      ...[409, 'attendance.session_locked'],
    ]);
    expect(await afterNight(system, '2027-02-22T09:00:00Z')).toEqual(before);
    expect(await reported(system)).toEqual(before.shown);
  });

  test('by a Session that is entered or closed only afterwards, whatever the setting says then', async ({
    system,
  }) => {
    const { officer, youth, lesson } = await school(system);
    await hold(system, officer, lesson, '2026-12-20', { present: youth.slice(1) });
    // Nobody opened the second. The third was begun from a paper list and never closed.
    const neverOpened = await createSession(officer, lesson, { date: '2026-12-27' });
    const begun = await createSession(officer, lesson, { date: '2027-01-03' });
    system.clock.set('2027-01-05T09:00:00Z');
    const entering = await signInWith(system, { role: 'hr_officer' });
    await enterLater(entering, begun);
    expect((await enterPerson(entering, begun, youth[0]!)).status).toBe(200);
    const alone = { shown: [1, 8, 2, 0], waits: [] };
    expect(await afterNight(system, '2027-02-07T21:00:00Z')).toEqual(alone);

    // By their days and this setting, both could be entered until the end of March.
    await setLockingDays(system, 90);
    const later = await signInWith(system, { role: 'hr_officer' });
    const sessions = '/api/attendance/sessions';
    const shownAs = async (id: string) => (await later.get(`${sessions}/${id}`)).body;
    const stored = [409, 'attendance.month_stored'];
    expect(await shownAs(neverOpened)).toMatchObject({ state: 'scheduled', canEnterUntil: null });
    expect(refusal(await enterLater(later, neverOpened))).toEqual(stored);
    expect(await shownAs(begun)).toMatchObject({ state: 'open', canEnterUntil: null });
    expect(refusal(await enterPerson(later, begun, youth[1]!))).toEqual(stored);
    const search = { name: 'yonas' };
    expect(
      refusal(await later.post(`${sessions}/${begun}/later-entry/name-search`, search)),
    ).toEqual(stored);
    expect(await reported(system)).toEqual(alone.shown);

    // It can still be closed, which says who was missing. Nobody puts that right any more.
    expect(await closeSession(later, begun)).toMatchObject({
      state: 'locked',
      closing: { lastDayToCorrect: '2027-04-03' },
    });
    expect(refusal(await correct(later, begun, youth[1]!, 'present'))).toEqual(stored);
    expect(
      refusal(await later.post(`${sessions}/${begun}/corrections/name-search`, search)),
    ).toEqual(stored);
    expect(await afterNight(system, '2027-02-09T09:00:00Z')).toEqual(alone);
    // Only the late closing itself is in the reports of the officers, like a merge.
    expect(await reported(system)).toEqual([2, 9, 11, 0]);
  });

  test('by the database user of the application', async ({ system }) => {
    const [may] = await queryAsOwner(
      system.database,
      `SELECT has_table_privilege('wbssms_app', 'attendance.school_month', 'UPDATE') AS change,
              has_table_privilege('wbssms_app', 'attendance.school_month', 'DELETE') AS remove`,
    );
    expect(may).toEqual({ change: false, remove: false });
  });
});

describe('a Session left open', () => {
  /** One Session that is closed, and one that nobody closed. */
  async function forgotten(system: TestSystem) {
    const all = await school(system);
    await hold(system, all.officer, all.lesson, '2026-12-20', { present: all.youth });
    system.clock.set('2027-01-03T05:30:00Z');
    const open = await openSession(all.officer, all.lesson, { date: '2027-01-03' });
    return { ...all, open };
  }

  test('holds up its month for 30 days, and is then left out for good', async ({ system }) => {
    const { open } = await forgotten(system);
    // 30 Tir, 30 days after the last day of Tahsas.
    expect(await afterNight(system, '2027-02-07T20:59:00Z')).toEqual({
      ...{ shown: undefined, waits: [TAHSAS] },
    });
    const alone = { shown: [1, 9, 1, 0], waits: [] };
    expect(await afterNight(system, '2027-02-07T21:00:00Z')).toEqual(alone);
    await closeSession(await signInWith(system, { role: 'hr_officer' }), open);
    expect(await afterNight(system, '2027-03-20T09:00:00Z')).toEqual(alone);
  });

  test('counts if it was closed in time, and is locked at once so long after its day', async ({
    system,
  }) => {
    const { open } = await forgotten(system);
    expect(await afterNight(system, '2027-02-07T09:00:00Z')).toEqual({
      ...{ shown: undefined, waits: [TAHSAS] },
    });
    const closed = await closeSession(await signInWith(system, { role: 'hr_officer' }), open);
    expect(closed).toMatchObject({ state: 'locked', closing: { lastDayToCorrect: '2027-01-10' } });
    const both = [2, 9, 11, 0];
    expect(await afterNight(system, '2027-02-07T09:05:00Z')).toEqual({ shown: both, waits: [] });
    expect(await reported(system)).toEqual(both);
  });
});

test('a vigil in the last night of a month is waited for, and one that nobody opened is not', async ({
  system,
}) => {
  const { officer, youth, lesson, adults } = await school(system);
  await hold(system, officer, lesson, '2026-12-20', { present: youth });
  const vigil = { date: '2027-01-08', time: '23:00' };
  const opened = await createSession(officer, lesson, vigil);
  await createSession(officer, adults, vigil);
  // Midnight has passed, and both can still be opened.
  const waiting = { shown: undefined, waits: [TAHSAS] };
  expect(await afterNight(system, '2027-01-08T21:05:00Z')).toEqual(waiting);
  const operator = await signInWith(system, { role: 'hr_officer' });
  expect((await operator.post(`/api/attendance/sessions/${opened}/open`)).status).toBe(200);
  for (const person of youth) await checkIn(operator, opened, person);
  await closeSession(operator, opened);
  // It was closed after midnight, and its day is still the 8th: seven days more are the 15th.
  expect(await afterNight(system, '2027-01-15T20:59:00Z')).toEqual(waiting);
  expect(await afterNight(system, '2027-01-15T21:00:00Z')).toEqual({
    ...{ shown: [2, 18, 2, 0], waits: [] },
  });
});

test('months from before this was counted are stored at once, by two copies of the API too', async () => {
  const system = await startTestSystem({ now: '2026-08-20T09:00:00Z' });
  try {
    const { officer, youth, lesson } = await school(system);
    await hold(system, officer, lesson, '2026-08-23', { present: youth });
    // 3 Pagume 2018.
    await hold(system, officer, lesson, '2026-09-08', { present: youth });
    await hold(system, officer, lesson, '2026-10-18', { present: youth });
    system.clock.set('2027-02-20T09:00:00Z');
    const auditor = await signInWith(system, { role: 'auditor' });
    expect((await totals(auditor, 2018)).waiting.map(({ from }) => from)).toEqual(['2026-08-07']);
    const copy = await system.startCopy();
    await Promise.all([system.runDailyJobs(), copy.runDailyJobs()]);
    await copy.stop();

    const before = await totals(auditor, 2018);
    expect(before.waiting).toEqual([]);
    expect(before.months).toHaveLength(12);
    // At 18 they belonged to Intermediates, so they came as guests.
    expect(month(before, '2026-08-07')).toEqual([2, 0, null, 18]);
    // Nobody had a Session then, so there is nothing to wait for.
    expect(month(before, '2026-07-08')).toEqual([0, 0, null, 0]);
    expect(month(await totals(auditor), '2026-10-11')).toEqual([1, 0, null, 9]);
  } finally {
    await system.stop();
  }
});

test('storing many months that is interrupted keeps what it has, and goes on from there', async ({
  system,
}) => {
  const { officer, youth, lesson } = await school(system);
  for (const day of ['2026-12-20', '2027-01-10', '2027-02-14']) {
    await hold(system, officer, lesson, day, { present: youth });
  }
  const [first, second] = ['2027-03-15T09:00:00Z', '2027-03-16T09:00:00Z'];
  system.clock.set(first);
  const auditor = await signInWith(system, { role: 'auditor' });
  const waits = async () => (await totals(auditor)).waiting.map(({ from }) => from);
  const YEKATIT = '2027-02-08';
  expect(await waits()).toEqual([TAHSAS, TIR, YEKATIT]);

  const owner = new pg.Client({ connectionString: system.database.ownerUrl });
  await owner.connect();
  try {
    // Makes the job stand still at the second month.
    await owner.query(
      `BEGIN; INSERT INTO attendance.school_month VALUES ('${TIR}', 0, 0, 0, 0, 0, now())`,
    );
    const night = system.runDailyJobs().catch((error: unknown) => error);
    await untilWaiting(owner, 1);
    expect(await waits()).toEqual([TIR, YEKATIT]);
    await owner.query(
      `SELECT pg_cancel_backend(pid) FROM pg_stat_activity
       WHERE datname = current_database() AND wait_event_type = 'Lock'`,
    );
    expect(await night).toBeInstanceOf(Error);
    await owner.query('ROLLBACK');
  } finally {
    await owner.end();
  }

  expect(await waits()).toEqual([TIR]);
  system.clock.set(second);
  await system.runDailyJobs();
  expect(await waits()).toEqual([]);
  const stored = await queryAsOwner(
    system.database,
    'SELECT first_day::text AS day, stored_at AS at FROM attendance.school_month ORDER BY 1',
  );
  expect(stored).toEqual([
    { day: TAHSAS, at: new Date(first) },
    { day: TIR, at: new Date(second) },
    { day: YEKATIT, at: new Date(first) },
  ]);
});

test('storing a month holds up nobody who opens, closes or sets up a Session', async ({
  system,
}) => {
  const { officer, youth, lesson, adults } = await school(system);
  await hold(system, officer, lesson, '2026-12-20', { present: youth });
  system.clock.set('2027-02-20T06:00:00Z');
  const owner = new pg.Client({ connectionString: system.database.ownerUrl });
  await owner.connect();
  try {
    await owner.query(
      `BEGIN; INSERT INTO attendance.school_month VALUES ('${TAHSAS}', 0, 0, 0, 0, 0, now())`,
    );
    const night = system.runDailyJobs();
    await untilWaiting(owner, 1);
    const operator = await signInWith(system, { role: 'hr_officer' });
    const work = openSession(operator, adults, { date: '2027-02-20' }).then((id) =>
      closeSession(operator, id),
    );
    // Without a limit, this and the job would wait for the owner for ever.
    const held = setTimeout(5_000, 'held up');
    expect(await Promise.race([work.then(() => 'done'), held])).toBe('done');
    await owner.query('ROLLBACK');
    await night;
  } finally {
    await owner.end();
  }
});

test('nothing can be asked for but a year, and its last month has the days of Pagume', async ({
  system,
}) => {
  const auditor = await signInWith(system, { role: 'auditor' });
  for (const more of [`sectionId=${YOUTH}`, 'from=2026-12-20', 'month=4', 'missedInARow=2']) {
    const { status } = await auditor.get(`/api/reports/school/attendance?year=2019&${more}`);
    expect(status, more).toBe(400);
  }
  const { months } = await totals(auditor, 2018);
  expect(months).toHaveLength(12);
  expect(months.at(-1)).toMatchObject({ from: '2026-08-07', to: '2026-09-10' });
  expect((await totals(auditor, 2030)).months).toEqual([]);
});
