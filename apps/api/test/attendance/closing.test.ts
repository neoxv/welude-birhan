import type { SessionPeople } from '@wbssms/shared/attendance';
import { describe, expect } from 'vitest';
import {
  attendanceAt,
  checkIn,
  close,
  closeSession,
  createProgram,
  createSession,
  openSession,
} from '../support/attendance.ts';
import { auditEntries, whileChangesWait } from '../support/audit.ts';
import type { TestClient } from '../support/client.ts';
import { leave, record, signInAsHrHead, suspension, termination } from '../support/decisions.ts';
import {
  PERMANENT_FORM,
  HONORARY_FORM,
  registerMember,
  setCategory,
  TRANSFER,
} from '../support/membership.ts';
import { HANA, moveToSection, register, YONAS } from '../support/people.ts';
import { JUNIORS } from '../support/settings.ts';
import type { TestSystem } from '../support/system.ts';
import { test } from '../support/test.ts';
import { CHILDREN, signInWith, YOUTH } from '../support/users.ts';

const SESSIONS = '/api/attendance/sessions';

const named = (givenName: string) => ({ ...YONAS, givenName });
const member = async (officer: TestClient, givenName: string) =>
  (await registerMember(officer, named(givenName), PERMANENT_FORM)).id;
const refusal = ({ status, body }: { status: number; body: { code?: string } }) => [
  status,
  body.code,
];

/** An open Session for Youth that began at 09:00, three hours ago, and who works with it. */
async function lesson(system: TestSystem) {
  const officer = await signInWith(system, { role: 'hr_officer' });
  const operator = await signInWith(system, { role: 'attendance_operator' });
  const programId = await createProgram(system, 'Bible study', [YOUTH]);
  return { officer, operator, programId, id: await openSession(operator, programId) };
}

describe('closing a Session', () => {
  test('records who was missing: Excused if On Leave that day, and otherwise Absent', async ({
    system,
  }) => {
    const { officer, operator, id } = await lesson(system);
    const head = await signInAsHrHead(system);
    const came = await register(officer, named('Came'));
    await register(officer, named('Learner'));
    await registerMember(officer, named('Probation'), TRANSFER);
    await record(head, await member(officer, 'Away'), leave('2026-12-20', '2026-12-20'));
    await record(head, await member(officer, 'Leaving'), leave('2026-12-21'));
    await record(head, await member(officer, 'Suspended'), suspension('2026-12-20', '2026-12-31'));
    await checkIn(operator, id, came);
    system.clock.advance({ minutes: 5 });
    const { user } = (await operator.get('/api/session')).body;

    const closed = await closeSession(operator, id);

    expect(closed).toMatchObject({
      state: 'closed',
      ...{ present: 0, late: 1, missing: 0 },
      closing: { closedAt: '2026-12-20T09:05:00.000Z', didNotCome: 5, excused: null },
    });
    expect((await operator.get(`${SESSIONS}/${id}`)).body).toEqual(closed);
    expect((await officer.get(`${SESSIONS}/${id}`)).body.closing).toMatchObject({
      ...{ didNotCome: 5, excused: 1 },
    });
    expect(await attendanceAt(officer, id)).toEqual({
      Came: 'late',
      Learner: 'absent',
      Probation: 'absent',
      Away: 'excused',
      Leaving: 'absent',
      Suspended: 'absent',
    });
    const { items } = (await officer.get(`${SESSIONS}/${id}/people`)).body as SessionPeople;
    expect(items.map(({ person }) => person.givenName)).toEqual(
      ['Away', 'Came', 'Learner', 'Leaving', 'Probation', 'Suspended'], // By name.
    );
    expect(items[0]).toMatchObject({
      isExpected: true,
      record: {
        status: 'excused',
        recordedAt: '2026-12-20T09:05:00.000Z',
        ...{ method: null, reason: null, isCorrected: false },
        recordedBy: user.username,
      },
    });
  });

  test('is logged once, without telling who was missing', async ({ system }) => {
    const { officer, operator, id } = await lesson(system);
    await register(officer, YONAS);
    const { user } = (await operator.get('/api/session')).body;
    const before = await auditEntries(system);

    await closeSession(operator, id);

    const added = (await auditEntries(system)).slice(before.length);
    expect(added).toMatchObject([
      {
        action: 'attendance.session_closed',
        actor_id: user.id,
        record_type: 'attendance.session',
        record_id: id,
        person_id: null,
        ...{ changes: {}, details: {} },
      },
    ]);
  });

  test('leaves out whoever is not on the Roster, and keeps them if they came', async ({
    system,
  }) => {
    const { officer, operator, id } = await lesson(system);
    const head = await signInAsHrHead(system);
    await register(officer, HANA);
    await record(head, await member(officer, 'Left'), await termination(head, '2026-12-20'));
    await setCategory(
      system,
      await member(officer, 'Longserving'),
      'special_regular',
      '2026-12-20',
    );
    await registerMember(officer, named('Honoured'), HONORARY_FORM);
    const guest = await registerMember(officer, named('Guest'), HONORARY_FORM);
    await checkIn(operator, id, guest.id);

    const { closing } = await closeSession(operator, id);

    expect(closing).toMatchObject({ didNotCome: 0 });
    expect(await attendanceAt(officer, id)).toEqual({ Guest: 'late' });
  });

  test('marks nobody at an open Program', async ({ system }) => {
    const { officer, operator } = await lesson(system);
    const yonas = await register(officer, YONAS);
    await register(officer, HANA);
    const id = await openSession(operator, await createProgram(system, 'Sunday liturgy'));
    await checkIn(operator, id, yonas);

    expect(await closeSession(operator, id)).toMatchObject({
      ...{ state: 'closed', late: 1, missing: null },
      closing: { didNotCome: 0 },
    });
    expect(await attendanceAt(officer, id)).toEqual({ Yonas: 'late' });
  });

  test('is possible only once it is open and has begun', async ({ system }) => {
    const { officer, operator, id, programId } = await lesson(system);
    await register(officer, YONAS);
    const later = await openSession(operator, programId, { time: '15:00' });
    const scheduled = await createSession(operator, programId, { time: '08:00' });

    expect(refusal(await close(operator, scheduled))).toEqual([409, 'attendance.cannot_close']);
    expect(refusal(await close(operator, later))).toEqual([409, 'attendance.not_begun']);
    expect(refusal(await close(operator, crypto.randomUUID()))).toEqual([
      404,
      'attendance.session_not_found',
    ]);
    expect(await attendanceAt(officer, later)).toEqual({ Yonas: null });
    await closeSession(operator, id);
    expect(refusal(await close(operator, id))).toEqual([409, 'attendance.cannot_close']);
    system.clock.set('2026-12-20T12:00:00Z');
    await closeSession(operator, later);
  });
});

describe('at the same moment', () => {
  test('two who close it leave one record for each person', async ({ system }) => {
    const { officer, operator, id } = await lesson(system);
    await register(officer, YONAS);
    await register(officer, named('Abel'));

    const answers = await whileChangesWait(system, 2, () => [
      close(operator, id),
      close(officer, id),
    ]);

    expect(answers.map(refusal).sort()).toEqual([
      [200, undefined],
      [409, 'attendance.cannot_close'],
    ]);
    expect(await attendanceAt(officer, id)).toEqual({ Abel: 'absent', Yonas: 'absent' });
    expect(await auditEntries(system, 'attendance.session_closed')).toHaveLength(1);
  });

  test('it waits for a check-in that has begun, and that person is not Absent', async ({
    system,
  }) => {
    const { officer, operator, id } = await lesson(system);
    const yonas = await register(officer, YONAS);
    await register(officer, named('Abel'));

    await whileChangesWait<unknown>(system, 2, (waiting) => [
      checkIn(operator, id, yonas),
      waiting(1).then(() => closeSession(officer, id)),
    ]);

    expect(await attendanceAt(officer, id)).toEqual({ Abel: 'absent', Yonas: 'late' });
  });

  test('whoever is checked in while it closes is refused, and Absent', async ({ system }) => {
    const { officer, operator, id } = await lesson(system);
    const yonas = await register(officer, YONAS);

    const [, attempt] = await whileChangesWait(system, 2, (waiting) => [
      close(officer, id),
      waiting(1).then(() =>
        operator.post(`${SESSIONS}/${id}/check-ins`, { personId: yonas, reason: 'lost' }),
      ),
    ]);

    expect(refusal(attempt!)).toEqual([409, 'attendance.session_not_open']);
    expect(await attendanceAt(officer, id)).toEqual({ Yonas: 'absent' });
  });
});

describe('a Session that was left open', () => {
  test('can be closed much later, by the Section and Status on its own day', async ({ system }) => {
    const { officer, id } = await lesson(system);
    const head = await signInAsHrHead(system);
    await record(head, await member(officer, 'Away'), leave('2026-12-20', '2026-12-27'));
    await record(head, await member(officer, 'Later'), leave('2026-12-21'));
    await record(head, await member(officer, 'Left'), await termination(head, '2026-12-21'));
    await moveToSection(system, await register(officer, named('Moved')), CHILDREN, '2026-12-21');
    await moveToSection(system, await register(officer, HANA), YOUTH, '2026-12-21');

    system.clock.set('2027-02-01T09:00:00Z');
    const operator = await signInWith(system, { role: 'attendance_operator' });
    await register(await signInWith(system, { role: 'hr_officer' }), named('Newcomer'));
    await closeSession(operator, id);

    const viewer = await signInWith(system, { role: 'hr_officer' });
    expect(await attendanceAt(viewer, id)).toEqual({
      ...{ Away: 'excused', Later: 'absent', Left: 'absent', Moved: 'absent' },
    });
    // The names stay hidden from the operator who closed it.
    expect((await operator.get(`${SESSIONS}/${id}/people`)).body).toEqual({
      items: [],
      withheld: 4,
    });
  });

  test('is listed until it is closed, for whoever may run it, and one never opened is not', async ({
    system,
  }) => {
    const { operator, id, programId } = await lesson(system);
    await createSession(operator, programId, { time: '08:00' });
    const liturgy = await openSession(operator, await createProgram(system, 'Sunday liturgy'));
    const leftOpen = async (now: string, grant: Parameters<typeof signInWith>[1]) => {
      system.clock.set(now);
      const { status, body } = await (
        await signInWith(system, grant)
      ).get('/api/attendance/left-open-sessions');
      return status === 200 ? body.items.map((session: { id: string }) => session.id) : status;
    };
    // It began at 06:00 in UTC.
    const [inTime, after] = ['2026-12-20T18:00:00Z', '2026-12-20T18:00:00.001Z'];

    expect(await leftOpen(inTime, { role: 'hr_officer' })).toEqual([]);
    for (const role of ['hr_officer', 'attendance_operator'] as const) {
      expect(await leftOpen(after, { role })).toEqual([id, liturgy]);
    }
    expect(await leftOpen(after, { role: 'section_head', sectionId: YOUTH })).toEqual([id]);
    expect(await leftOpen(after, { role: 'section_head', sectionId: CHILDREN })).toEqual([]);
    for (const role of ['system_administrator', 'records_officer', 'hr_head', 'auditor'] as const) {
      expect(await leftOpen(after, { role })).toBe(403);
    }

    await closeSession(await signInWith(system, { role: 'hr_officer' }), id);
    expect(await leftOpen('2027-06-01T09:00:00Z', { role: 'hr_officer' })).toEqual([liturgy]);
  });
});

test('what is recorded about a closed Session does not follow later decisions', async ({
  system,
}) => {
  const { officer, operator, id } = await lesson(system);
  const head = await signInAsHrHead(system);
  const [ill, left, moved, came] = [
    await member(officer, 'Ill'),
    await member(officer, 'Left'),
    await register(officer, named('Moved')),
    await member(officer, 'Came'),
  ];
  const joined = await register(officer, HANA);
  await checkIn(operator, id, came);
  await closeSession(operator, id);
  const closed = (await officer.get(`${SESSIONS}/${id}`)).body;
  const before = (await officer.get(`${SESSIONS}/${id}/people`)).body as SessionPeople;

  // All with effect from the day of the Session.
  await record(head, ill, leave('2026-12-20'));
  for (const personId of [left, came]) {
    await record(head, personId, await termination(head, '2026-12-20'));
  }
  await moveToSection(system, moved, JUNIORS, '2026-12-20');
  await moveToSection(system, joined, YOUTH, '2026-12-20');
  await register(officer, named('Newcomer'));

  const after = (await officer.get(`${SESSIONS}/${id}/people`)).body as SessionPeople;
  const kept = ({ items }: SessionPeople) =>
    items.map(({ person, isExpected, record }) => [person.givenName, isExpected, record]);
  expect(kept(after)).toEqual(kept(before));
  expect(await attendanceAt(officer, id)).toEqual({
    ...{ Came: 'late', Ill: 'absent', Left: 'absent', Moved: 'absent' },
  });
  expect((await officer.get(`${SESSIONS}/${id}`)).body).toEqual(closed);
});
