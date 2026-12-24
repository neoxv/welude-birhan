import type { SessionDetails, SessionPeople } from '@wbssms/shared/attendance';
import type { SchoolAttendance } from '@wbssms/shared/attendance-reports';
import { describe, expect } from 'vitest';
import {
  attendanceAt,
  close,
  closeSession,
  correct,
  createProgram,
  createSession,
  enterLater,
  enterPerson,
  findByName,
  openSession,
} from '../support/attendance.ts';
import { auditEntries } from '../support/audit.ts';
import type { TestClient, TestResponse } from '../support/client.ts';
import {
  leave,
  record,
  signInAsHrHead,
  signInAsPerson,
  termination,
} from '../support/decisions.ts';
import { PERMANENT_FORM, registerMember } from '../support/membership.ts';
import { named, register } from '../support/people.ts';
import type { TestSystem } from '../support/system.ts';
import { test } from '../support/test.ts';
import { CHILDREN, signInWith, YOUTH } from '../support/users.ts';

/**
 * The attendance of a Session that nobody could take at the door, entered from a paper list. The
 * Session began at 09:00 on 20 December 2026, so it could be opened until 21:00. Whenever it is
 * closed, it locks at the end of 27 December.
 */

const refusal = ({ status, body }: TestResponse) => [status, body?.code];
const shown = async (browser: TestClient, id: string) =>
  (await browser.get(`/api/attendance/sessions/${id}`)).body as SessionDetails;

async function past(system: TestSystem, now = '2026-12-22T09:00:00Z') {
  const officer = await signInWith(system, { role: 'hr_officer' });
  const operator = await signInWith(system, { role: 'attendance_operator' });
  const programId = await createProgram(system, 'Bible study', [YOUTH]);
  const id = await createSession(operator, programId);
  const came = await register(officer, named('Came'));
  const late = await register(officer, named('Late'));
  await register(officer, named('Missing'));
  system.clock.set(now);
  return { officer, operator, programId, id, came, late };
}

describe('a Session that nobody opened in time', () => {
  test('is entered from a paper list, and then closed as usual', async ({ system }) => {
    const { officer, operator, id, came, late } = await past(system);
    const joined = await register(officer, named('Joined'));
    expect(await shown(officer, id)).toMatchObject({
      ...{ state: 'scheduled', enteredLater: null, canEnterUntil: '2026-12-27' },
    });

    const { status, body } = await enterLater(officer, id);
    expect([status, body.state]).toEqual([200, 'open']);
    expect((await enterPerson(officer, id, came)).body).toMatchObject({
      isRepeat: false,
      record: { status: 'present', method: 'name', reason: 'paper_list' },
    });
    await enterPerson(officer, id, late, 'late');
    expect((await enterPerson(officer, id, late, 'present')).body).toMatchObject({
      ...{ isRepeat: true, record: { status: 'late' } },
    });
    const closed = await closeSession(operator, id);

    expect(closed).toMatchObject({
      ...{ state: 'closed', present: 1, late: 1, canEnterUntil: null },
      // It is closed on the 22nd, and the seven days count from its own.
      closing: { lastDayToCorrect: '2026-12-27' },
    });
    // Joined was registered after that day, so nobody expected them.
    expect(await attendanceAt(officer, id)).toEqual({
      ...{ Came: 'present', Late: 'late', Missing: 'absent' },
    });
    expect((await correct(officer, id, joined, 'present')).status).toBe(204);
  });

  test('says that it was entered later, by whom and why', async ({ system }) => {
    const { officer, operator, id, came } = await past(system);
    await enterLater(officer, id, 'The power was cut');
    await enterPerson(officer, id, came);
    await closeSession(officer, id);

    const { user } = (await officer.get('/api/session')).body;
    const entered = { at: '2026-12-22T09:00:00.000Z', by: user.username };
    expect((await shown(officer, id)).enteredLater).toEqual({
      ...{ ...entered, reason: 'The power was cut' },
    });
    // The reason may tell of people, so it is for those who correct attendance.
    expect((await shown(operator, id)).enteredLater).toEqual({ ...entered, reason: null });
    expect(await auditEntries(system, 'attendance.entry_begun')).toMatchObject([
      { record_id: id, changes: { reason: {} } },
    ]);
    const [checkIn] = await auditEntries(system, 'attendance.person_checked_in');
    expect(checkIn).toMatchObject({ person_id: came });
  });

  test('judges everyone by the day of the Session', async ({ system }) => {
    const { officer, id } = await past(system, '2026-12-20T09:00:00Z');
    const head = await signInAsHrHead(system);
    const away = (await registerMember(officer, named('Away'), PERMANENT_FORM)).id;
    const left = (await registerMember(officer, named('Left'), PERMANENT_FORM)).id;
    await record(head, away, leave('2026-12-20', '2026-12-20'));
    await record(head, left, await termination(head, '2026-12-20'));
    system.clock.set('2026-12-22T09:00:00Z');
    await enterLater(officer, id);

    expect(refusal(await enterPerson(officer, id, left))).toEqual([
      ...[409, 'attendance.member_terminated'],
    ]);
    await closeSession(officer, id);

    expect(await attendanceAt(officer, id)).toMatchObject({ Away: 'excused', Came: 'absent' });
    expect(Object.keys(await attendanceAt(officer, id))).not.toContain('Left');
  });

  test('can be entered until the day on which it would lock, and no longer', async ({ system }) => {
    const { officer, id, came, late } = await past(system, '2026-12-27T20:59:00Z');
    await enterLater(officer, id);
    expect((await enterPerson(officer, id, came)).status).toBe(200);

    // Midnight in Addis Ababa.
    system.clock.set('2026-12-27T21:00:00Z');
    expect(refusal(await enterPerson(officer, id, late))).toEqual([
      ...[409, 'attendance.entry_too_late'],
    ]);
    expect((await shown(officer, id)).canEnterUntil).toBeNull();
    // It can still be closed, like any other that was left open.
    expect((await close(officer, id)).status).toBe(200);
  });

  test('stays as it is once that day has passed', async ({ system }) => {
    const { officer, id } = await past(system, '2026-12-27T21:00:00Z');
    expect(refusal(await enterLater(officer, id))).toEqual([409, 'attendance.entry_too_late']);
    expect(await shown(officer, id)).toMatchObject({ state: 'scheduled', canEnterUntil: null });
  });
});

describe('a Session that was opened and then left', () => {
  test('is entered in the same way, beside those who were checked in', async ({ system }) => {
    const { officer, operator, programId, came, late } = await past(system, '2026-12-20T09:00:00Z');
    const id = await openSession(operator, programId, { time: '10:00' });
    await operator.post(`/api/attendance/sessions/${id}/check-ins`, {
      ...{ personId: came, reason: 'forgotten' },
    });
    system.clock.set('2026-12-21T09:00:00Z');
    await enterLater(officer, id);
    await enterPerson(officer, id, late);
    await closeSession(officer, id);
    expect(await attendanceAt(officer, id)).toMatchObject({
      ...{ Came: 'late', Late: 'present', Missing: 'absent' },
    });
  });
});

describe('it is refused', () => {
  test('while attendance can still be taken at the door, and once it is closed', async ({
    system,
  }) => {
    const { officer, operator, programId, id, came } = await past(system, '2026-12-20T18:00:00Z');
    expect((await shown(officer, id)).canEnterUntil).toBeNull();
    expect(refusal(await enterLater(officer, id))).toEqual([409, 'attendance.not_over']);

    system.clock.set('2026-12-20T09:00:00Z');
    const other = await openSession(operator, programId, { time: '10:00' });
    await closeSession(operator, other);
    system.clock.set('2026-12-22T09:00:00Z');
    expect(refusal(await enterLater(officer, other))).toEqual([
      ...[409, 'attendance.already_closed'],
    ]);
    // Not before someone has said why.
    expect(refusal(await enterPerson(officer, id, came))).toEqual([
      ...[409, 'attendance.entry_not_begun'],
    ]);
    expect((await enterLater(officer, id, ' ')).status).toBe(400);
    await enterLater(officer, id);
    expect(refusal(await enterLater(officer, id))).toEqual([409, 'attendance.entry_begun']);
  });

  test('to a locked Session', async ({ system }) => {
    const { officer, id } = await past(system);
    await enterLater(officer, id);
    await closeSession(officer, id);
    system.clock.set('2026-12-30T09:00:00Z');
    expect((await shown(officer, id)).state).toBe('locked');
    expect(refusal(await enterLater(officer, id))).toEqual([409, 'attendance.already_closed']);
  });

  test('to everyone but HR Officers for that Section, also at the door', async ({ system }) => {
    const { officer, operator, id, came } = await past(system);
    const elsewhere = await signInWith(system, { role: 'hr_officer', sectionId: CHILDREN });
    const youth = await signInWith(system, { role: 'section_head', sectionId: YOUTH });
    for (const browser of [operator, elsewhere, youth]) {
      expect(refusal(await enterLater(browser, id))).toEqual([403, 'app.no_access']);
    }
    await enterLater(officer, id);
    for (const browser of [operator, elsewhere, youth]) {
      expect(refusal(await enterPerson(browser, id, came))).toEqual([403, 'app.no_access']);
    }
    expect(refusal(await findByName(operator, id, 'Came'))).toEqual([409, 'attendance.too_late']);
    const search = `/api/attendance/sessions/${id}/later-entry/name-search`;
    expect((await officer.post(search, { name: 'Came' })).body.items).toHaveLength(1);
    expect((await operator.post(search, { name: 'Came' })).status).toBe(403);
  });

  test('for the own attendance', async ({ system }) => {
    const { officer, id } = await past(system, '2026-12-20T09:00:00Z');
    const me = await register(officer, named('Myself'));
    const myself = await signInAsPerson(system, me, { role: 'hr_officer' }, false);
    system.clock.set('2026-12-22T09:00:00Z');
    await enterLater(myself, id);

    expect(refusal(await enterPerson(myself, id, me))).toEqual([403, 'app.own_record']);
    expect((await enterPerson(officer, id, me)).status).toBe(200);
    const { items } = (await officer.get(`/api/attendance/sessions/${id}/people`))
      .body as SessionPeople;
    expect(items.find(({ person }) => person.id === me)!.record!.status).toBe('present');
  });
});

test('a month waits until no Session of it can be entered any more', async ({ system }) => {
  const officer = await signInWith(system, { role: 'hr_officer' });
  const programId = await createProgram(system, 'Bible study', [YOUTH]);
  // 29 Tahsas, the last day but one of the month.
  await createSession(officer, programId, { date: '2027-01-07' });
  const auditor = await signInWith(system, { role: 'auditor' });
  const waiting = async (now: string) => {
    system.clock.set(now);
    await system.runDailyJobs();
    const { body } = await auditor.get('/api/reports/school/attendance?year=2019');
    return (body as SchoolAttendance).waiting.map(({ from }) => from);
  };

  expect(await waiting('2027-01-14T09:00:00Z')).toEqual(['2026-12-10']);
  expect(await waiting('2027-01-15T09:00:00Z')).toEqual([]);
});
