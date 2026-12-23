import type { Session } from '@wbssms/shared/attendance';
import { describe, expect } from 'vitest';
import { auditEntries } from '../support/audit.ts';
import {
  closeSession,
  createProgram,
  createSession,
  openSession,
  THIS_MORNING,
} from '../support/attendance.ts';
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
  await closeSession(system, id);
  expect((await open(id)).body.code).toBe('attendance.session_not_scheduled');
  expect((await operator.get(`${SESSIONS}/${id}`)).body.state).toBe('closed');

  for (const { status, body } of [
    await open(crypto.randomUUID()),
    await operator.get(`${SESSIONS}/${crypto.randomUUID()}`),
  ]) {
    expect([status, body.code]).toEqual([404, 'attendance.session_not_found']);
  }
  expect(await openSession(operator, programId, { date: '2026-12-21' })).toEqual(
    expect.any(String),
  );
});
