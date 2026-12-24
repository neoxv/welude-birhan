import type { Session } from '@wbssms/shared/attendance';
import type { Role } from '@wbssms/shared/identity';
import { describe, expect } from 'vitest';
import { auditEntries } from '../support/audit.ts';
import {
  checkIn,
  closeSession,
  createProgram,
  createSession,
  openSession,
  THIS_MORNING,
} from '../support/attendance.ts';
import { HANA, register, YONAS } from '../support/people.ts';
import type { TestSystem } from '../support/system.ts';
import { test } from '../support/test.ts';
import { signInWith, YOUTH } from '../support/users.ts';

const SESSIONS = '/api/attendance/sessions';

describe('setting up', () => {
  test('an Attendance Operator creates one Session, at a time in Addis Ababa', async ({
    system,
  }) => {
    const programId = await createProgram(system, 'Bible study', [YOUTH]);
    const operator = await signInWith(system, { role: 'attendance_operator' });

    const { status, body } = await operator.post(SESSIONS, {
      programId,
      date: '2026-12-27',
      time: '09:30',
      location: ' Main hall ',
    });

    expect(status).toBe(201);
    expect(body.items).toEqual([
      {
        id: expect.any(String),
        program: { id: programId, name: 'Bible study', sectionIds: [YOUTH] },
        startsAt: '2026-12-27T06:30:00.000Z',
        location: 'Main hall',
        state: 'scheduled',
        attendance: {
          from: '2026-12-27T03:30:00.000Z',
          until: '2026-12-27T18:30:00.000Z',
          timing: 'before',
        },
        present: 0,
        late: 0,
      },
    ]);
    expect(await auditEntries(system, 'attendance.session_created')).toMatchObject([
      {
        record_type: 'attendance.session',
        record_id: body.items[0].id,
        changes: {
          programId: { new: programId },
          startsAt: { new: '2026-12-27T06:30:00.000Z' },
          location: { new: 'Main hall' },
        },
      },
    ]);
  });

  test('a weekly series has a Session on every seventh day of the range', async ({ system }) => {
    const programId = await createProgram(system, 'Sunday liturgy');
    const operator = await signInWith(system, { role: 'attendance_operator' });
    const series = { ...THIS_MORNING, programId, date: '2026-12-27', time: '01:30' };

    const { status, body } = await operator.post(SESSIONS, {
      ...series,
      weeklyUntil: '2027-01-17',
    });

    expect(status).toBe(201);
    // Half past one at night there is still the day before in UTC.
    expect(body.items.map(({ startsAt }: Session) => startsAt)).toEqual([
      '2026-12-26T22:30:00.000Z',
      '2027-01-02T22:30:00.000Z',
      '2027-01-09T22:30:00.000Z',
      '2027-01-16T22:30:00.000Z',
    ]);
    expect(await auditEntries(system, 'attendance.session_created')).toHaveLength(4);
  });

  test('what cannot be right is refused, and then nothing is created', async ({ system }) => {
    const programId = await createProgram(system, 'Sunday liturgy');
    const operator = await signInWith(system, { role: 'attendance_operator' });
    await createSession(operator, programId, { date: '2027-01-03' });
    const attempt = async (details: object) => {
      const { status, body } = await operator.post(SESSIONS, {
        ...THIS_MORNING,
        programId,
        ...details,
      });
      return [status, body.code];
    };

    // The second of the three is there already.
    expect(await attempt({ date: '2026-12-27', weeklyUntil: '2027-01-10' })).toEqual([
      409,
      'attendance.session_exists',
    ]);
    expect(await attempt({ weeklyUntil: '2026-12-19' })).toEqual([
      400,
      'attendance.series_ends_before_start',
    ]);
    expect(await attempt({ weeklyUntil: '2027-12-31' })).toEqual([
      400,
      'attendance.series_too_long',
    ]);
    expect(await attempt({ date: '2026-12-19' })).toEqual([400, 'attendance.session_in_past']);
    expect(await attempt({ programId: crypto.randomUUID() })).toEqual([
      404,
      'attendance.program_not_found',
    ]);
    for (const wrong of [
      { time: '24:00' },
      { time: '9:00' },
      { location: ' ' },
      { date: 'today' },
    ]) {
      expect(await attempt(wrong)).toEqual([400, 'app.invalid_request']);
    }
    const { items } = (await operator.get(`${SESSIONS}?from=2026-12-20&to=2027-01-19`)).body;
    expect(items).toHaveLength(1);
    // A year of Sundays is fine.
    expect(await attempt({ date: '2027-01-10', weeklyUntil: '2028-01-09' })).toEqual([
      201,
      undefined,
    ]);
  });
});

test('the Sessions of some days at the school, in the order in which they begin', async ({
  system,
}) => {
  const [liturgy, lesson] = [
    await createProgram(system, 'Sunday liturgy'),
    await createProgram(system, 'Bible study', [YOUTH]),
  ];
  const operator = await signInWith(system, { role: 'attendance_operator' });
  await createSession(operator, lesson, { date: '2026-12-27', time: '23:59' });
  await createSession(operator, liturgy, { date: '2026-12-21', time: '00:00' });
  await createSession(operator, liturgy, { date: '2026-12-28', time: '00:00' });
  await createSession(operator, lesson, { date: '2026-12-20' });
  const list = (days: string) => operator.get(`${SESSIONS}?${days}`);

  const { items } = (await list('from=2026-12-21&to=2026-12-27')).body;

  expect(items.map(({ program, startsAt }: Session) => [program.name, startsAt])).toEqual([
    ['Sunday liturgy', '2026-12-20T21:00:00.000Z'],
    ['Bible study', '2026-12-27T20:59:00.000Z'],
  ]);
  for (const wrong of [
    '',
    'from=2026-12-21',
    'from=2026-12-21&to=2026-12-20',
    'from=2026-01-01&to=2026-12-31',
  ]) {
    expect((await list(wrong)).status).toBe(400);
  }
});

test('a Session is opened once', async ({ system }) => {
  const programId = await createProgram(system, 'Sunday liturgy');
  const operator = await signInWith(system, { role: 'attendance_operator' });
  const id = await createSession(operator, programId);
  const open = (sessionId: string) => operator.post(`${SESSIONS}/${sessionId}/open`);

  const answers = await Promise.all([open(id), open(id)]);

  expect(answers.map(({ status }) => status).sort()).toEqual([200, 409]);
  expect(answers.find(({ status }) => status === 200)?.body.state).toBe('open');
  expect(answers.find(({ status }) => status === 409)?.body.code).toBe(
    'attendance.session_not_scheduled',
  );
  expect((await operator.get(`${SESSIONS}/${id}`)).body.state).toBe('open');
  expect(await auditEntries(system, 'attendance.session_opened')).toMatchObject([
    { record_type: 'attendance.session', record_id: id },
  ]);
  await closeSession(operator, id);
  expect((await open(id)).body.code).toBe('attendance.session_not_scheduled');
  expect((await operator.get(`${SESSIONS}/${id}`)).body.state).toBe('closed');

  for (const { status, body } of [
    await open(crypto.randomUUID()),
    await operator.get(`${SESSIONS}/${crypto.randomUUID()}`),
  ]) {
    expect([status, body.code]).toEqual([404, 'attendance.session_not_found']);
  }
  expect(await openSession(operator, programId, { time: '10:00' })).toEqual(expect.any(String));
});

describe('attendance is taken from 3 hours before the Session begins until 12 hours after', () => {
  /** A night vigil that begins at 22:00 in Addis Ababa, which is 19:00 in UTC, and two Learners. */
  async function vigil(system: TestSystem) {
    const officer = await signInWith(system, { role: 'records_officer' });
    const [hana, yonas] = [await register(officer, HANA), await register(officer, YONAS)];
    const operator = await signInWith(system, { role: 'attendance_operator' });
    const id = await createSession(operator, await createProgram(system, 'Vigil', [YOUTH]), {
      time: '22:00',
    });
    /** Someone who has just signed in, at this moment. */
    const at = (now: string, role: Role = 'attendance_operator') => {
      system.clock.set(now);
      return signInWith(system, { role });
    };
    return { id, hana, yonas, at };
  }
  const attendance = {
    from: '2026-12-20T16:00:00.000Z',
    until: '2026-12-21T07:00:00.000Z',
  };
  const tooEarly = [409, 'attendance.too_early'];
  const tooLate = [409, 'attendance.too_late'];

  test('it opens then and not before or after', async ({ system }) => {
    const { id, at } = await vigil(system);
    const attempt = async (now: string) => {
      const operator = await at(now);
      const { status, body } = await operator.post(`${SESSIONS}/${id}/open`);
      return [status, body.code ?? body.attendance.timing];
    };

    expect(await attempt('2026-12-20T15:59:59.999Z')).toEqual(tooEarly);
    expect(await attempt('2026-12-21T07:00:00.001Z')).toEqual(tooLate);
    const operator = await at('2026-12-21T07:00:01Z');
    expect((await operator.get(`${SESSIONS}/${id}`)).body.state).toBe('scheduled');
    expect(await auditEntries(system, 'attendance.session_opened')).toEqual([]);
    expect(await attempt('2026-12-20T16:00:00Z')).toEqual([200, 'during']);
  });

  test('a Session left open takes no attendance and names nobody once it is over', async ({
    system,
  }) => {
    const { id, hana, yonas, at } = await vigil(system);
    await (await at('2026-12-20T16:00:00Z')).post(`${SESSIONS}/${id}/open`);

    const inTime = await at('2026-12-21T07:00:00Z');
    expect((await inTime.get(`${SESSIONS}/${id}`)).body.attendance).toEqual({
      ...attendance,
      timing: 'during',
    });
    expect((await inTime.get(`${SESSIONS}/${id}/name-search?name=yonas`)).status).toBe(200);
    expect((await inTime.get(`${SESSIONS}/${id}/people`)).body.items).toHaveLength(1);
    expect((await checkIn(inTime, id, yonas)).record.status).toBe('late');

    const after = await at('2026-12-21T07:00:00.001Z');
    expect((await after.get(`${SESSIONS}/${id}`)).body).toMatchObject({
      state: 'open',
      late: 1,
      attendance: { ...attendance, timing: 'after' },
    });
    for (const { status, body } of [
      await after.get(`${SESSIONS}/${id}/name-search?name=hana`),
      await after.post(`${SESSIONS}/${id}/check-ins`, { personId: hana, reason: 'lost' }),
      await after.post(`${SESSIONS}/${id}/check-ins`, { personId: yonas, reason: 'lost' }),
    ]) {
      expect([status, body.code]).toEqual(tooLate);
      expect(JSON.stringify(body)).not.toMatch(/Hana|Yonas/);
    }
    expect((await after.get(`${SESSIONS}/${id}/people`)).body).toEqual({ items: [], withheld: 1 });

    // Someone who may see basic details anyway still sees who came.
    const officer = await at('2026-12-21T07:00:00.001Z', 'hr_officer');
    expect((await officer.get(`${SESSIONS}/${id}/people`)).body.items).toHaveLength(1);
  });

  test('before it, the Session says from when', async ({ system }) => {
    const { id, at } = await vigil(system);
    const operator = await at('2026-12-20T15:59:59.999Z');

    expect((await operator.get(`${SESSIONS}/${id}`)).body.attendance).toEqual({
      ...attendance,
      timing: 'before',
    });
  });
});
