import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import {
  checkIn,
  closeSession,
  correct,
  createProgram,
  createSession,
  openSession,
} from '../support/attendance.ts';
import {
  byName,
  historyOf,
  hold,
  numbers,
  peopleOf,
  sessionsOf,
  summaryOf,
} from '../support/attendance-reports.ts';
import type { TestClient } from '../support/client.ts';
import {
  leave,
  readmission,
  record,
  signInAsHrHead,
  suspension,
  termination,
} from '../support/decisions.ts';
import {
  HONORARY_FORM,
  PERMANENT_FORM,
  registerMember,
  setCategory,
} from '../support/membership.ts';
import { moveToSection, register, YONAS } from '../support/people.ts';
import { ADULTS } from '../support/settings.ts';
import { startTestSystem, type TestSystem } from '../support/system.ts';
import { signInWith, YOUTH } from '../support/users.ts';

/** What the rate and the other numbers mean, case by case. */

const SUNDAYS = ['2026-12-20', '2026-12-27', '2027-01-03', '2027-01-10'] as const;

let system: TestSystem;
let officer: TestClient;
let lesson: string;
beforeEach(async () => {
  system = await startTestSystem();
  officer = await signInWith(system, { role: 'hr_officer' });
  lesson = await createProgram(system, 'Bible study', [YOUTH]);
});
afterEach(() => system.stop());

const learner = (givenName: string) => register(officer, { ...YONAS, givenName });
const member = async (givenName: string, form: object = PERMANENT_FORM) =>
  (await registerMember(officer, { ...YONAS, givenName }, form)).id;
const later = () => system.clock.set('2027-01-31T09:00:00Z');
/** Present, Late, Excused, Absent, visits, the rate, and how often missed in a row. */
const report = async (asked?: object) => {
  later();
  return byName(await peopleOf(officer, asked));
};

test('of the times they were expected, how often someone came, late or not', async () => {
  const [abel, beza] = [await learner('Abel'), await learner('Beza')];
  await learner('Caleb');
  await hold(system, officer, lesson, SUNDAYS[0], { present: [abel, beza] });
  await hold(system, officer, lesson, SUNDAYS[1], { present: [beza], late: [abel] });
  await hold(system, officer, lesson, SUNDAYS[2], { present: [beza] });

  expect(await report()).toEqual({
    Abel: [1, 1, 0, 1, 0, 67, 1],
    Beza: [3, 0, 0, 0, 0, 100, 0],
    Caleb: [0, 0, 0, 3, 0, 0, 3],
  });
});

test('Excused lowers no rate, and with nothing else there is none', async () => {
  const [abel, beza, caleb] = [await member('Abel'), await member('Beza'), await member('Caleb')];
  const head = await signInAsHrHead(system);
  await record(head, abel, leave('2026-12-27', '2027-01-03'));
  await record(head, beza, leave('2026-12-20'));
  // Suspended Members are still expected.
  await record(head, caleb, suspension('2026-12-20', '2026-12-31'));
  for (const day of SUNDAYS) await hold(system, officer, lesson, day);

  expect(await report()).toEqual({
    // Absent, twice Excused, Absent: missed twice in a row.
    Abel: [0, 0, 2, 2, 0, 0, 2],
    Beza: [0, 0, 4, 0, 0, null, 0],
    Caleb: [0, 0, 0, 4, 0, 0, 4],
  });
});

test('an Excused Session neither ends nor adds to a row of absences', async () => {
  const abel = await member('Abel');
  await record(await signInAsHrHead(system), abel, leave('2027-01-03', '2027-01-04'));
  await hold(system, officer, lesson, SUNDAYS[0], { present: [abel] });
  for (const day of SUNDAYS.slice(1)) await hold(system, officer, lesson, day);

  expect(await report()).toEqual({ Abel: [1, 0, 1, 2, 0, 33, 2] });
});

test('a row of absences goes on over a termination and a readmission', async () => {
  const abel = await member('Abel');
  const head = await signInAsHrHead(system);
  await hold(system, officer, lesson, SUNDAYS[0]);
  await record(head, abel, await termination(head, '2026-12-21'));
  // Not expected, so nothing is recorded.
  await hold(system, officer, lesson, SUNDAYS[1]);
  await record(head, abel, readmission('2027-01-01'));
  await hold(system, officer, lesson, SUNDAYS[2]);

  expect(await report()).toEqual({ Abel: [0, 0, 0, 2, 0, 0, 2] });
  expect(byName(await peopleOf(officer, { missedInARow: 2 }))).toHaveProperty('Abel');
});

test('who comes without being expected is counted as a visit, and has no rate from it', async () => {
  const abel = await learner('Abel');
  const honorary = await member('Beza', HONORARY_FORM);
  const special = await member('Caleb');
  await setCategory(system, special, 'special_regular', '2026-12-20');
  const older = await register(officer, {
    ...YONAS,
    givenName: 'Dawit',
    personal: { gender: 'male', birthDate: { date: '1980-01-01', precision: 'day' } },
  });
  const liturgy = await createProgram(system, 'Sunday liturgy');
  await hold(system, officer, lesson, SUNDAYS[0], { present: [honorary, special, older] });
  await hold(system, officer, lesson, SUNDAYS[1]);
  await hold(system, officer, liturgy, SUNDAYS[2], { present: [abel] });

  expect(await report()).toEqual({
    // Coming to the open Program ends no row of absences, but it is the last time he came.
    Abel: [0, 0, 0, 2, 1, 0, 2],
    Beza: [0, 0, 0, 0, 1, null, 0],
    Caleb: [0, 0, 0, 0, 1, null, 0],
    Dawit: [0, 0, 0, 0, 1, null, 0],
  });
  const { items } = await peopleOf(officer);
  expect(items.map(({ lastCameOn }) => lastCameOn)).toEqual([
    ...['2027-01-03', '2026-12-20', '2026-12-20', '2026-12-20'],
  ]);
  const { bySection, byProgram, sessions } = await summaryOf(officer);
  expect(sessions).toBe(3);
  expect(byProgram.map(({ program, ...figures }) => [program.name, ...numbers(figures)])).toEqual([
    ['Bible study', 0, 0, 0, 2, 3],
    ['Sunday liturgy', 0, 0, 0, 0, 1],
  ]);
  expect(bySection.find(({ sectionId }) => sectionId === ADULTS)).toMatchObject({ visits: 1 });
});

test('only closed Sessions count: none that is open, to come or was never opened', async () => {
  const abel = await learner('Abel');
  await hold(system, officer, lesson, SUNDAYS[0], { present: [abel] });
  system.clock.set(`${SUNDAYS[1]}T05:30:00Z`);
  const open = await openSession(officer, lesson, { date: SUNDAYS[1] });
  await checkIn(officer, open, abel);
  await createSession(officer, lesson, { date: SUNDAYS[2] });

  expect(await report()).toEqual({ Abel: [1, 0, 0, 0, 0, 100, 0] });
  expect((await sessionsOf(officer)).total).toBe(1);

  // One that was left open counts from when somebody closes it, on its own day.
  await closeSession(officer, open);
  expect(await report()).toEqual({ Abel: [2, 0, 0, 0, 0, 100, 0] });
  expect((await sessionsOf(officer, { to: SUNDAYS[1] })).total).toBe(2);
});

test('a corrected record counts as what it is now, and one without a status not at all', async () => {
  const [abel, beza] = [await learner('Abel'), await learner('Beza')];
  const guest = await member('Caleb', HONORARY_FORM);
  const id = await hold(system, officer, lesson, SUNDAYS[0], { present: [beza, guest] });
  await hold(system, officer, lesson, SUNDAYS[1]);
  await correct(officer, id, abel, 'late');
  await correct(officer, id, beza, 'absent');
  // The guest was neither there nor expected.
  expect((await correct(officer, id, guest, null)).status).toBe(204);

  expect(await report()).toEqual({
    Abel: [0, 1, 0, 1, 0, 50, 1],
    Beza: [0, 0, 0, 2, 0, 0, 2],
  });
  expect(await historyOf(officer, guest)).toMatchObject({ items: [], total: 0, lastCameOn: null });
});

test('who joined, left or moved counts only for the Sessions at which they were expected', async () => {
  const [abel, beza] = [await member('Abel'), await learner('Beza')];
  const head = await signInAsHrHead(system);
  await record(head, abel, await termination(head, '2027-01-03'));
  await hold(system, officer, lesson, SUNDAYS[0], { present: [abel, beza] });
  await hold(system, officer, lesson, SUNDAYS[1]);
  const caleb = await learner('Caleb');
  await moveToSection(system, beza, ADULTS, '2027-01-03');
  await hold(system, officer, lesson, SUNDAYS[2], { present: [caleb] });
  await hold(system, officer, lesson, SUNDAYS[3]);

  expect(await report()).toEqual({
    Abel: [1, 0, 0, 1, 0, 50, 1],
    Beza: [1, 0, 0, 1, 0, 50, 1],
    Caleb: [1, 0, 0, 1, 0, 50, 1],
  });
});

test('a decision from an earlier day changes nothing about a closed Session', async () => {
  const abel = await member('Abel');
  await hold(system, officer, lesson, SUNDAYS[0]);
  await hold(system, officer, lesson, SUNDAYS[1]);
  await record(await signInAsHrHead(system), abel, leave('2026-12-20', '2027-01-08'));
  expect(await report()).toEqual({ Abel: [0, 0, 0, 2, 0, 0, 2] });
});

describe('the period', () => {
  test('has both of its days, and a Session is on the day at the school on which it begins', async () => {
    const abel = await learner('Abel');
    // A vigil from 23:00 until the morning, and one from half past midnight, which is 21:30 UTC.
    const vigil = async (now: string, date: string, time: string) => {
      system.clock.set(now);
      const id = await openSession(officer, lesson, { date, time });
      await checkIn(officer, id, abel);
      system.clock.advance({ hours: 6 });
      await closeSession(officer, id);
    };
    await vigil('2026-12-26T19:30:00Z', '2026-12-26', '23:00');
    await vigil('2026-12-27T21:10:00Z', '2026-12-28', '00:30');
    later();

    const on = async (from: string, to = from) =>
      (await sessionsOf(officer, { from, to })).items.map(({ startsAt }) => startsAt);
    expect(await on('2026-12-25')).toEqual([]);
    expect(await on('2026-12-26')).toEqual(['2026-12-26T20:00:00.000Z']);
    expect(await on('2026-12-27')).toEqual([]);
    expect(await on('2026-12-28')).toEqual(['2026-12-27T21:30:00.000Z']);
    expect(await on('2026-12-26', '2026-12-28')).toHaveLength(2);
    const { items } = await peopleOf(officer);
    expect(items[0]!.lastCameOn).toBe('2026-12-28');
  });

  test('limits a row of absences too', async () => {
    const abel = await learner('Abel');
    for (const day of SUNDAYS.slice(0, 3)) await hold(system, officer, lesson, day);
    await hold(system, officer, lesson, SUNDAYS[3], { present: [abel] });

    expect((await report()).Abel).toEqual([1, 0, 0, 3, 0, 25, 0]);
    expect((await report({ to: SUNDAYS[2] })).Abel).toEqual([0, 0, 0, 3, 0, 0, 3]);
    expect((await report({ from: SUNDAYS[1], to: SUNDAYS[2] })).Abel!.at(-1)).toBe(2);
  });

  test('cannot end in the future or before it begins', async () => {
    const abel = await learner('Abel');
    const codes = async (from: string, to: string) => {
      const asked = [
        ...['summary', 'sessions', 'people'].map((path) =>
          officer.post(`/api/reports/attendance/${path}`, { from, to }),
        ),
        officer.get(`/api/attendance/people/${abel}?from=${from}&to=${to}`),
      ];
      return new Set(
        (await Promise.all(asked)).map(({ status, body }) => `${status} ${body.code}`),
      );
    };
    expect(await codes('2026-12-01', '2026-12-21')).toEqual(new Set(['400 reports.day_in_future']));
    expect(await codes('2026-12-20', '2026-12-19')).toEqual(
      new Set(['400 attendanceReports.ends_before_start']),
    );
  });
});

test('people can be limited to who missed so many in a row, and ordered by rate', async () => {
  const [abel, beza, caleb] = [
    await learner('Abel'),
    await learner('Beza'),
    await learner('Caleb'),
  ];
  await hold(system, officer, lesson, SUNDAYS[0], { present: [abel, beza] });
  await hold(system, officer, lesson, SUNDAYS[1], { present: [beza] });
  await hold(system, officer, lesson, SUNDAYS[2], { present: [beza] });
  await member('Dawit', HONORARY_FORM).then((guest) =>
    hold(system, officer, lesson, SUNDAYS[3], { present: [guest, caleb] }),
  );

  expect(Object.keys(await report({ missedInARow: 2 }))).toEqual(['Abel']);
  expect(Object.keys(await report({ missedInARow: 1 }))).toEqual(['Abel', 'Beza']);
  // Nobody can miss more Sessions than there were.
  expect(await report({ missedInARow: 5 })).toEqual({});
  const { items } = await peopleOf(officer, { order: 'rate' });
  expect(items.map(({ person }) => person.givenName)).toEqual(['Abel', 'Caleb', 'Beza', 'Dawit']);
});
