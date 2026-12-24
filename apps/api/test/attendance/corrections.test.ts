import type { SessionDetails, SessionPeople } from '@wbssms/shared/attendance';
import type { Role } from '@wbssms/shared/identity';
import { describe, expect } from 'vitest';
import {
  attendanceAt,
  checkIn,
  closeSession,
  correct,
  createProgram,
  createSession,
  openSession,
} from '../support/attendance.ts';
import { auditEntries, whileChangesWait } from '../support/audit.ts';
import type { TestClient } from '../support/client.ts';
import { leave, record, signInAsHrHead, termination } from '../support/decisions.ts';
import { familyOf } from '../support/family.ts';
import { HONORARY_FORM, registerMember, memberNamed } from '../support/membership.ts';
import { HANA, moveToSection, register, YONAS, named } from '../support/people.ts';
import { queryAsOwner } from '../support/postgres.ts';
import { JUNIORS } from '../support/settings.ts';
import type { TestSystem } from '../support/system.ts';
import { test } from '../support/test.ts';
import { CHILDREN, signInWith, YOUTH } from '../support/users.ts';

const SESSIONS = '/api/attendance/sessions';

const refusal = ({ status, body }: { status: number; body?: { code?: string } }) => [
  status,
  body?.code,
];
const done = [204, undefined];

/** A closed Session for Youth at 09:00, which Abel came to at 12:00 and Yonas did not. */
async function lesson(system: TestSystem) {
  const officer = await signInWith(system, { role: 'hr_officer' });
  const operator = await signInWith(system, { role: 'attendance_operator' });
  const programId = await createProgram(system, 'Bible study', [YOUTH]);
  const id = await openSession(operator, programId);
  const abel = await memberNamed(officer, 'Abel');
  const yonas = await memberNamed(officer, 'Yonas');
  await checkIn(operator, id, abel);
  await closeSession(operator, id);
  return { officer, operator, programId, id, abel, yonas };
}

const peopleAt = async (browser: TestClient, id: string) =>
  (await browser.get(`${SESSIONS}/${id}/people`)).body as SessionPeople;
const itemOf = async (browser: TestClient, id: string, personId: string) =>
  (await peopleAt(browser, id)).items.find(({ person }) => person.id === personId);

test('a correction changes the record and keeps the old value, reason, user and time', async ({
  system,
}) => {
  const { officer, operator, id, yonas } = await lesson(system);
  const { user } = (await officer.get('/api/session')).body;
  const closedBy = (await operator.get('/api/session')).body.user;
  system.clock.advance({ hours: 1 });

  expect(refusal(await correct(officer, id, yonas, 'present', ' Card not read '))).toEqual(done);
  system.clock.advance({ hours: 1 });
  expect(refusal(await correct(officer, id, yonas, 'late', 'Came at ten'))).toEqual(done);

  expect(await itemOf(officer, id, yonas)).toMatchObject({
    isExpected: true,
    record: {
      status: 'late',
      // He was never checked in: this is when the Session closed.
      ...{ recordedAt: '2026-12-20T09:00:00.000Z', recordedBy: closedBy.username },
      ...{ method: null, reason: null, isCorrected: true },
    },
    corrections: {
      ifMissing: 'absent',
      made: [
        {
          ...{ from: 'absent', to: 'present', reason: 'Card not read' },
          ...{ correctedAt: '2026-12-20T10:00:00.000Z', correctedBy: user.username },
        },
        {
          ...{ from: 'present', to: 'late', reason: 'Came at ten' },
          ...{ correctedAt: '2026-12-20T11:00:00.000Z', correctedBy: user.username },
        },
      ],
    },
  });
  expect((await officer.get(`${SESSIONS}/${id}`)).body).toMatchObject({
    ...{ present: 0, late: 2, closing: { didNotCome: 0, excused: 0 } },
  });
});

test('how someone was checked in stays on record when they turn out not to have come', async ({
  system,
}) => {
  const { officer, id, abel } = await lesson(system);
  const before = await itemOf(officer, id, abel);

  await correct(officer, id, abel, 'absent', 'Someone else had his card');

  expect((await itemOf(officer, id, abel))!.record).toEqual({
    ...before!.record!,
    ...{ status: 'absent', isCorrected: true },
  });
});

test('the audit log says that a record was corrected, and nothing about attendance', async ({
  system,
}) => {
  const { officer, id, yonas } = await lesson(system);
  const { user } = (await officer.get('/api/session')).body;

  await correct(officer, id, yonas, 'present', 'Card not read');

  const entries = await auditEntries(system, 'attendance.record_corrected');
  expect(entries).toMatchObject([
    {
      actor_id: user.id,
      ...{ record_type: 'attendance.record', person_id: yonas },
      changes: { status: { sensitive: true }, reason: { sensitive: true } },
      details: { sessionId: id },
    },
  ]);
  expect(JSON.stringify(entries)).not.toMatch(/present|absent|not read/i);
});

test('a correction needs a reason and has to change something', async ({ system }) => {
  const { officer, id, yonas } = await lesson(system);

  for (const reason of ['', '  ', 'a\nb', 'x'.repeat(501), undefined]) {
    const body = { personId: yonas, status: 'present', reason };
    const answer = await officer.post(`${SESSIONS}/${id}/corrections`, body);
    expect(refusal(answer)).toEqual([400, 'app.invalid_request']);
  }
  expect(refusal(await correct(officer, id, yonas, 'absent'))).toEqual([
    409,
    'attendance.nothing_to_correct',
  ]);
  expect(refusal(await correct(officer, id, crypto.randomUUID(), 'present'))).toEqual([
    404,
    'people.person_not_found',
  ]);
  expect((await itemOf(officer, id, yonas))!.corrections!.made).toEqual([]);
});

describe('someone who did not come', () => {
  test('is Excused if they were On Leave that day by what is on record now, or else Absent', async ({
    system,
  }) => {
    const { officer, id, abel, yonas } = await lesson(system);
    expect(refusal(await correct(officer, id, yonas, 'excused'))).toEqual([
      409,
      'attendance.not_by_standing',
    ]);
    const head = await signInAsHrHead(system);
    for (const personId of [abel, yonas]) await record(head, personId, leave('2026-12-20'));

    // The leave changes nothing by itself, but the officer can see that something is to be corrected.
    expect(await itemOf(officer, id, yonas)).toMatchObject({
      record: { status: 'absent', isCorrected: false },
      corrections: { ifMissing: 'excused' },
    });
    expect(refusal(await correct(officer, id, yonas, 'excused', 'On leave'))).toEqual(done);
    expect(refusal(await correct(officer, id, abel, 'absent'))).toEqual([
      409,
      'attendance.not_by_standing',
    ]);
    expect(await attendanceAt(officer, id)).toEqual({ Abel: 'late', Yonas: 'excused' });
  });

  test('and was not expected has no attendance any more, but the history of it', async ({
    system,
  }) => {
    const { officer, operator, id } = await lesson(system);
    const programId = await createProgram(system, 'Sunday liturgy');
    const open = await openSession(operator, programId);
    const guest = (await registerMember(officer, named('Guest'), HONORARY_FORM)).id;
    await checkIn(operator, open, guest);
    await closeSession(operator, open);
    expect(refusal(await correct(officer, open, guest, 'absent'))).toEqual([
      409,
      'attendance.not_by_standing',
    ]);

    expect(refusal(await correct(officer, open, guest, null, 'Wrong person'))).toEqual(done);

    expect(await peopleAt(officer, open)).toMatchObject({
      items: [
        {
          ...{ isExpected: false, record: null },
          corrections: { ifMissing: null, made: [{ from: 'late', to: null }] },
        },
      ],
      withheld: 0,
    });
    expect((await officer.get(`${SESSIONS}/${open}`)).body).toMatchObject({ present: 0, late: 0 });
    // To others there is nobody.
    expect(await peopleAt(operator, open)).toEqual({ items: [], withheld: 0 });
    // And it can be put right again.
    expect(refusal(await correct(officer, open, guest, null))).toEqual([
      409,
      'attendance.nothing_to_correct',
    ]);
    expect(refusal(await correct(officer, open, guest, 'present'))).toEqual(done);
    expect(await attendanceAt(officer, open)).toEqual({ Guest: 'present' });
    expect(id).not.toBe(open);
  });
});

describe('when the standing has changed since', () => {
  test('whoever is on record can still be corrected to have come', async ({ system }) => {
    const { officer, id, yonas } = await lesson(system);
    const head = await signInAsHrHead(system);
    await record(head, yonas, await termination(head, '2026-12-20'));

    // Terminated that day, as it turns out. So he was not expected, and need not stay Absent.
    expect((await itemOf(officer, id, yonas))!.corrections!.ifMissing).toBeNull();
    expect(refusal(await correct(officer, id, yonas, 'present'))).toEqual(done);
    expect(refusal(await correct(officer, id, yonas, null))).toEqual(done);
    expect(await itemOf(officer, id, yonas)).toMatchObject({ isExpected: false, record: null });
  });

  test('a correction judges anew whether they were expected', async ({ system }) => {
    const { officer, id } = await lesson(system);
    const hana = await register(officer, HANA);
    await correct(officer, id, hana, 'present');
    expect(await itemOf(officer, id, hana)).toMatchObject({
      isExpected: false,
      corrections: { ifMissing: null },
    });

    await moveToSection(system, hana, YOUTH, '2026-12-20');
    expect((await itemOf(officer, id, hana))!.isExpected).toBe(false);
    expect(refusal(await correct(officer, id, hana, 'absent'))).toEqual(done);
    expect((await itemOf(officer, id, hana))!.isExpected).toBe(true);
  });
});

describe('someone who came and was not checked in', () => {
  test('is found by name and added, by the rules of check-in', async ({ system }) => {
    const { officer, id } = await lesson(system);
    const hana = await register(officer, HANA);
    const left = await memberNamed(officer, 'Left');
    const head = await signInAsHrHead(system);
    await record(head, left, await termination(head, '2026-12-20'));
    const [guardian] = (await familyOf(officer, hana)).relatives;

    const { status, body } = await officer.post(`${SESSIONS}/${id}/corrections/name-search`, {
      name: 'hana',
    });
    expect([status, body.items]).toMatchObject([200, [{ id: hana, sectionId: CHILDREN }]]);
    expect((await auditEntries(system, 'attendance.people_searched')).at(-1)).toMatchObject({
      ...{ record_id: id, details: { results: 1 } },
    });

    expect(refusal(await correct(officer, id, hana, 'present'))).toEqual(done);
    expect(await itemOf(officer, id, hana)).toMatchObject({
      isExpected: false,
      record: { status: 'present', method: null, isCorrected: true },
      corrections: { made: [{ from: null, to: 'present' }] },
    });
    expect(refusal(await correct(officer, id, left, 'present'))).toEqual([
      409,
      'attendance.member_terminated',
    ]);
    expect(refusal(await correct(officer, id, guardian.personId, 'present'))).toEqual([
      409,
      'attendance.not_registered',
    ]);
  });
});

describe('who may correct', () => {
  const others: Role[] = [
    ...(['system_administrator', 'records_officer', 'hr_head'] as const),
    ...(['attendance_operator', 'auditor'] as const),
  ];
  const noAccess = [403, 'app.no_access'];
  const attempts = async (browser: TestClient, id: string, personId: string) => [
    refusal(await correct(browser, id, personId, 'present')),
    refusal(await browser.post(`${SESSIONS}/${id}/corrections/name-search`, { name: 'yonas' })),
  ];

  test('no other role does, nor finds people by it', async ({ system }) => {
    const { officer, id, yonas } = await lesson(system);

    for (const role of others) {
      const browser = await signInWith(system, { role });
      expect([role, await attempts(browser, id, yonas)]).toEqual([role, [noAccess, noAccess]]);
    }
    const head = await signInWith(system, { role: 'section_head', sectionId: YOUTH });
    expect(await attempts(head, id, yonas)).toEqual([noAccess, noAccess]);
    for (const { status } of [
      await correct(system.client(), id, yonas, 'present'),
      await system.client().post(`${SESSIONS}/${id}/corrections/name-search`, { name: 'yonas' }),
    ]) {
      expect(status).toBe(401);
    }
    expect(await attendanceAt(officer, id)).toEqual({ Abel: 'late', Yonas: 'absent' });
  });

  test('an operator gets no names from a closed Session', async ({ system }) => {
    const { operator, id } = await lesson(system);

    expect(await peopleAt(operator, id)).toEqual({ items: [], withheld: 2 });
    const { status, body } = await operator.post(`${SESSIONS}/${id}/name-search`, {
      name: 'yonas',
    });
    expect([status, body.code]).toEqual([409, 'attendance.session_not_open']);
  });

  test('a Section Head sees that a record was corrected, but not from what or why', async ({
    system,
  }) => {
    const { officer, id, yonas } = await lesson(system);
    await correct(officer, id, yonas, 'present', 'Card not read');
    const head = await signInWith(system, { role: 'section_head', sectionId: YOUTH });

    const item = await itemOf(head, id, yonas);

    expect(item!.record).toMatchObject({ status: 'present', isCorrected: true });
    expect(item).not.toHaveProperty('corrections');
    expect(JSON.stringify(item)).not.toMatch(/absent|not read/i);
  });

  test('an HR Officer of one Section keeps to it', async ({ system }) => {
    const { officer, operator, id, yonas } = await lesson(system);
    const hana = await register(officer, HANA);
    await correct(officer, id, hana, 'present');
    const liturgy = await openSession(operator, await createProgram(system, 'Sunday liturgy'));
    await checkIn(operator, liturgy, yonas);
    await closeSession(operator, liturgy);
    const limited = await signInWith(system, { role: 'hr_officer', sectionId: YOUTH });

    expect(refusal(await correct(limited, id, yonas, 'present'))).toEqual(done);
    expect(refusal(await correct(limited, liturgy, yonas, 'present'))).toEqual(noAccess);
    // Neither for Hana, who was a guest, nor for nobody.
    for (const personId of [hana, crypto.randomUUID()]) {
      expect(refusal(await correct(limited, id, personId, 'late'))).toEqual(noAccess);
    }
    const search = await limited.post(`${SESSIONS}/${id}/corrections/name-search`, {
      name: 'hana',
    });
    expect(search.body.items).toEqual([]);
    expect(await peopleAt(limited, id)).toMatchObject({ items: { length: 2 }, withheld: 1 });
    expect(refusal(await correct(limited, crypto.randomUUID(), yonas, 'present'))).toEqual(
      noAccess,
    );
  });
});

test('only a closed Session is corrected', async ({ system }) => {
  const { officer, operator, programId, yonas } = await lesson(system);
  const scheduled = await createSession(operator, programId, { time: '10:00' });
  const open = await openSession(operator, programId, { time: '11:00' });

  for (const id of [scheduled, open]) {
    const search = await officer.post(`${SESSIONS}/${id}/corrections/name-search`, {
      name: 'yonas',
    });
    for (const answer of [await correct(officer, id, yonas, 'present'), search]) {
      expect(refusal(answer)).toEqual([409, 'attendance.session_not_closed']);
    }
  }
  expect(refusal(await correct(officer, crypto.randomUUID(), yonas, 'present'))).toEqual([
    404,
    'attendance.session_not_found',
  ]);
});

test('corrections at the same moment follow each other', async ({ system }) => {
  const { officer, id, yonas } = await lesson(system);
  const hana = await register(officer, HANA);
  const other = await signInWith(system, { role: 'hr_officer' });

  for (const [personId, first] of [
    [yonas, 'absent'],
    [hana, null],
  ] as const) {
    const answers = await whileChangesWait(system, 2, (waiting) => [
      correct(officer, id, personId, 'present'),
      waiting(1).then(() => correct(other, id, personId, 'late')),
    ]);

    expect(answers.map(refusal)).toEqual([done, done]);
    expect((await itemOf(officer, id, personId))!.corrections!.made).toMatchObject([
      { from: first, to: 'present' },
      { from: 'present', to: 'late' },
    ]);
  }
});

test('the history follows the order in which corrections were made, not the clock', async ({
  system,
}) => {
  const { officer, id, yonas } = await lesson(system);
  system.clock.advance({ hours: 1 });
  await correct(officer, id, yonas, 'present', 'First');
  // Two in the same moment, and one after the clock of the server was put right.
  await correct(officer, id, yonas, 'late', 'Second');
  system.clock.advance({ minutes: -1 });
  await correct(officer, id, yonas, 'present', 'Third');

  const { corrections } = (await itemOf(officer, id, yonas))!;
  expect(corrections!.made.map(({ reason }) => reason)).toEqual(['First', 'Second', 'Third']);
});

test('the database lets the application neither change nor delete a correction', async ({
  system,
}) => {
  const [granted] = await queryAsOwner(
    system.database,
    `SELECT string_agg(privilege_type, ',' ORDER BY privilege_type) AS rights
     FROM information_schema.role_table_grants
     WHERE grantee = 'wbssms_app' AND table_schema = 'attendance' AND table_name = 'correction'`,
  );
  expect(granted).toEqual({ rights: 'INSERT,SELECT' });
});

describe('locking', () => {
  const locked = [409, 'attendance.session_locked'];

  /** The answer to a correction by someone who has just signed in, at this moment. */
  async function at(system: TestSystem, now: string, id: string, personId: string) {
    system.clock.set(now);
    const officer = await signInWith(system, { role: 'hr_officer' });
    const { status } = (await itemOf(officer, id, personId))!.record!;
    const answer = await correct(officer, id, personId, status === 'late' ? 'present' : 'late');
    return {
      answer: refusal(answer),
      body: (await officer.get(`${SESSIONS}/${id}`)).body,
      officer,
    };
  }

  test('happens after seven whole days, at midnight at the school', async ({ system }) => {
    const { id, yonas } = await lesson(system);

    // Closed on 20 December. Midnight in Addis Ababa is 21:00 in UTC.
    const before = await at(system, '2026-12-27T20:59:59.999Z', id, yonas);
    expect(before.answer).toEqual(done);
    expect(before.body).toMatchObject({
      state: 'closed',
      closing: { lastDayToCorrect: '2026-12-27' },
    });
    const after = await at(system, '2026-12-27T21:00:00.000Z', id, yonas);
    expect(after.answer).toEqual(locked);
    expect(after.body.state).toBe('locked');
    const { officer } = after;
    expect((await officer.get(`${SESSIONS}?from=2026-12-20&to=2026-12-20`)).body.items).toEqual([
      expect.objectContaining({ id, state: 'locked' }),
    ]);

    // Nothing else changes it either, and what was corrected can still be read.
    expect(refusal(await officer.post(`${SESSIONS}/${id}/open`))).toEqual([
      409,
      'attendance.too_late',
    ]);
    expect(refusal(await officer.post(`${SESSIONS}/${id}/close`))).toEqual([
      409,
      'attendance.cannot_close',
    ]);
    const checkIn = { personId: yonas, reason: 'lost' };
    expect(refusal(await officer.post(`${SESSIONS}/${id}/check-ins`, checkIn))).toEqual([
      409,
      'attendance.session_not_open',
    ]);
    const search = await officer.post(`${SESSIONS}/${id}/corrections/name-search`, {
      name: 'yonas',
    });
    expect(refusal(search)).toEqual(locked);
    expect((await itemOf(officer, id, yonas))!.corrections!.made).toHaveLength(1);
  });

  test('counts from the day of the Session, not from that of its closing', async ({ system }) => {
    const officer = await signInWith(system, { role: 'hr_officer' });
    const yonas = await register(officer, YONAS);
    const id = await openSession(officer, await createProgram(system, 'Bible study', [YOUTH]));
    // The next day at the school.
    system.clock.set('2026-12-21T09:00:00Z');
    const closed = await closeSession(await signInWith(system, { role: 'hr_officer' }), id);
    expect(closed).toMatchObject({ state: 'closed', closing: { lastDayToCorrect: '2026-12-27' } });

    expect((await at(system, '2026-12-27T20:59:59Z', id, yonas)).answer).toEqual(done);
    expect((await at(system, '2026-12-27T21:00:00Z', id, yonas)).answer).toEqual(locked);
  });

  test('is there at once for a Session that is closed after its last day to correct', async ({
    system,
  }) => {
    const officer = await signInWith(system, { role: 'hr_officer' });
    const yonas = await register(officer, YONAS);
    const programId = await createProgram(system, 'Bible study', [YOUTH]);
    const inTime = await openSession(officer, programId);
    const tooLate = await openSession(officer, programId, { time: '10:00' });

    // The last moment of the seventh day after it, and the first of the eighth.
    system.clock.set('2026-12-27T20:59:59Z');
    const closer = await signInWith(system, { role: 'hr_officer' });
    expect(await closeSession(closer, inTime)).toMatchObject({ state: 'closed' });
    system.clock.set('2026-12-27T21:00:00Z');
    expect(await closeSession(closer, tooLate)).toMatchObject({
      state: 'locked',
      closing: { closedAt: '2026-12-27T21:00:00.000Z', lastDayToCorrect: '2026-12-27' },
    });

    // Closing still judged everyone, and nobody can put it right.
    expect(await attendanceAt(closer, tooLate)).toEqual({ Yonas: 'absent' });
    expect(refusal(await correct(closer, tooLate, yonas, 'present'))).toEqual(locked);
    const search = await closer.post(`${SESSIONS}/${tooLate}/corrections/name-search`, {
      name: 'yonas',
    });
    expect(refusal(search)).toEqual(locked);
  });

  describe('when the setting changes', () => {
    const set = async (system: TestSystem, lockingDays: number) => {
      const administrator = await system.signInAsAdministrator();
      const { status } = await administrator.patch('/api/settings/thresholds', { lockingDays });
      expect(status).toBe(200);
    };

    test('a higher number unlocks nothing', async ({ system }) => {
      const { id, yonas } = await lesson(system);
      expect((await at(system, '2026-12-28T09:00:00Z', id, yonas)).answer).toEqual(locked);

      await set(system, 90);

      const { answer, body } = await at(system, '2026-12-28T09:00:00Z', id, yonas);
      expect(answer).toEqual(locked);
      expect(body).toMatchObject({ state: 'locked', closing: { lastDayToCorrect: '2026-12-27' } });
    });

    test('a lower number locks nothing earlier', async ({ system }) => {
      const { id, yonas } = await lesson(system);

      await set(system, 1);

      const { answer, body } = await at(system, '2026-12-27T20:59:59Z', id, yonas);
      expect(answer).toEqual(done);
      expect(body).toMatchObject({ state: 'closed', closing: { lastDayToCorrect: '2026-12-27' } });
      expect((await at(system, '2026-12-27T21:00:00Z', id, yonas)).answer).toEqual(locked);
    });

    test('the new number holds for the Sessions that are closed from then on', async ({
      system,
    }) => {
      const { operator, programId, yonas } = await lesson(system);
      const later = await openSession(operator, programId, { time: '10:00' });
      await set(system, 2);

      expect(await closeSession(operator, later)).toMatchObject({
        closing: { lastDayToCorrect: '2026-12-22' },
      });
      expect((await at(system, '2026-12-22T20:59:59Z', later, yonas)).answer).toEqual(done);
      expect((await at(system, '2026-12-22T21:00:00Z', later, yonas)).answer).toEqual(locked);
    });
  });

  test('refuses a correction that was waiting when midnight came', async ({ system }) => {
    const { id, abel, yonas } = await lesson(system);
    system.clock.set('2026-12-27T20:59:59Z');
    const [first, second, third] = await Promise.all(
      [1, 2, 3].map(() => signInWith(system, { role: 'hr_officer' })),
    );

    const answers = await whileChangesWait(system, 3, (waiting) => [
      correct(first!, id, abel, 'present'),
      waiting(1).then(() => correct(second!, id, yonas, 'present')),
      waiting(2).then(() => {
        system.clock.set('2026-12-27T21:00:00Z');
        return correct(third!, id, yonas, 'late');
      }),
    ]);

    expect(answers.map(refusal)).toEqual([done, locked, locked]);
    expect(await attendanceAt(first!, id)).toEqual({ Abel: 'present', Yonas: 'absent' });
  });
});

describe('what a closed Session tells whoever may not see everyone', () => {
  const detailsAt = async (browser: TestClient, id: string) =>
    (await browser.get(`${SESSIONS}/${id}`)).body as SessionDetails;

  test('an operator is not told how many were On Leave, whichever way they ask', async ({
    system,
  }) => {
    const { officer, id, programId, yonas } = await lesson(system);
    await record(await signInAsHrHead(system), yonas, leave('2026-12-20'));
    await correct(officer, id, yonas, 'excused', 'On leave');
    const operator = await signInWith(system, { role: 'attendance_operator' });
    const other = await openSession(operator, programId, { time: '10:00' });

    const answers = [
      await detailsAt(operator, id),
      await closeSession(operator, other),
      await operator.get(`${SESSIONS}?from=2026-12-20&to=2026-12-20`),
      await peopleAt(operator, id),
    ];

    // Yonas is the only one missing at the first, so one Excused would tell it all.
    expect(answers.slice(0, 2)).toMatchObject([
      { closing: { didNotCome: 1, excused: null } },
      { closing: { didNotCome: 2, excused: null } },
    ]);
    expect(JSON.stringify(answers)).not.toMatch(/"excused":[^n]|absent/);
    expect((await detailsAt(officer, id)).closing).toMatchObject({ didNotCome: 1, excused: 1 });
  });

  test('a Section Head who runs other Programs too is told only about the own Section', async ({
    system,
  }) => {
    const { officer, id } = await lesson(system);
    const children = await openSession(officer, await createProgram(system, 'Stories', [CHILDREN]));
    await register(officer, HANA);
    await closeSession(officer, children);
    const both = await signInWith(
      system,
      { role: 'section_head', sectionId: YOUTH },
      { role: 'attendance_operator' },
    );

    expect((await detailsAt(both, id)).closing).toMatchObject({ didNotCome: 1, excused: 0 });
    expect((await detailsAt(both, children)).closing).toMatchObject({
      ...{ didNotCome: 1, excused: null },
    });
  });

  test('a Section Head does not see that somebody who has moved since was missing', async ({
    system,
  }) => {
    const { officer, id, abel, yonas } = await lesson(system);
    const guest = await register(officer, HANA);
    await correct(officer, id, guest, 'present');
    const head = await signInWith(system, { role: 'section_head', sectionId: YOUTH });
    const limited = await signInWith(system, { role: 'hr_officer', sectionId: YOUTH });
    expect((await detailsAt(head, id)).closing).toMatchObject({ didNotCome: 1, excused: 0 });

    // By the Section known now, neither belonged to Youth that day. Abel came, and Yonas did not.
    for (const personId of [abel, yonas]) {
      await moveToSection(system, personId, JUNIORS, '2026-12-20');
    }

    for (const browser of [head, limited]) {
      const details = await detailsAt(browser, id);
      expect(details).toMatchObject({ present: 1, late: 1 });
      expect(details.closing).toMatchObject({ didNotCome: 0, excused: 0 });
      // Abel is counted like any guest of another Section.
      expect(await peopleAt(browser, id)).toEqual({ items: [], withheld: 2 });
    }
    expect((await detailsAt(officer, id)).closing).toMatchObject({ didNotCome: 1, excused: 0 });
  });
});
