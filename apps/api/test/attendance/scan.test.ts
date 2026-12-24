import { describe, expect } from 'vitest';
import {
  checkIn,
  closeSession,
  createProgram,
  createSession,
  openSession,
} from '../support/attendance.ts';
import { auditEntries, whileChangesWait } from '../support/audit.ts';
import { cancel, cardOf, codesOf } from '../support/cards.ts';
import type { TestClient } from '../support/client.ts';
import { record, signInAsHrHead, suspension, termination } from '../support/decisions.ts';
import { CHILD_FORM, fileForm, FIRST_SEMESTER } from '../support/membership.ts';
import { HANA, register, YONAS } from '../support/people.ts';
import { queryAsOwner } from '../support/postgres.ts';
import type { TestSystem } from '../support/system.ts';
import { test } from '../support/test.ts';
import { signInWith, YOUTH } from '../support/users.ts';

const SESSIONS = '/api/attendance/sessions';

const scan = (browser: TestClient, sessionId: string, text: unknown) =>
  browser.post(`${SESSIONS}/${sessionId}/scans`, { text });

/** At 08:55 an operator has an open Session at 09:00, and Hana (10) and Yonas (19) have cards. */
async function atTheDoor(system: TestSystem) {
  system.clock.set('2026-12-20T05:55:00Z');
  const officer = await signInWith(system, { role: 'records_officer' });
  const [hana, yonas] = [await register(officer, HANA), await register(officer, YONAS)];
  const [hanasCard, yonasCard] = (await codesOf(officer, hana, yonas)) as [string, string];
  const operator = await signInWith(system, { role: 'attendance_operator' });
  const id = await openSession(operator, await createProgram(system, 'Sunday liturgy'));
  return { officer, operator, id, hana, yonas, hanasCard, yonasCard };
}

test('scanning a card checks its owner in and names them', async ({ system }) => {
  const { operator, id, hana, hanasCard } = await atTheDoor(system);
  const { user } = (await operator.get('/api/session')).body;

  const { status, body } = await scan(operator, id, hanasCard);

  const kept = {
    status: 'present',
    recordedAt: '2026-12-20T05:55:00.000Z',
    method: 'card',
    reason: null,
    recordedBy: user.username,
    isCorrected: false,
  };
  expect([status, body]).toEqual([
    200,
    {
      outcome: 'checked_in',
      person: {
        id: hana,
        givenName: 'Hana',
        fatherName: 'Dawit',
        grandfatherName: 'Alemu',
        memberNumber: null,
        sectionId: expect.any(String),
      },
      record: kept,
      isRepeat: false,
      isSuspended: false,
    },
  ]);
  expect((await operator.get(`${SESSIONS}/${id}/people`)).body.items).toMatchObject([
    { person: { id: hana }, record: kept },
  ]);
  expect(await auditEntries(system, 'attendance.person_checked_in')).toMatchObject([
    { actor_id: user.id, person_id: hana, changes: { method: { old: null, new: 'card' } } },
  ]);
});

test('a printed card still works when the key of the encrypted codes is lost', async ({
  system,
}) => {
  const { officer, operator, id, hana, hanasCard } = await atTheDoor(system);
  // What is stored can no longer be read, as with another ENCRYPTION_KEY.
  await queryAsOwner(system.database, `UPDATE cards.code SET encrypted_token = 'unreadable'`);

  expect((await officer.post('/api/cards/print', { personIds: [hana] })).status).toBe(500);
  expect((await scan(operator, id, hanasCard)).body).toMatchObject({
    outcome: 'checked_in',
    person: { id: hana },
  });
});

test('a card shown after the grace period is late', async ({ system }) => {
  const { operator, id, hanasCard } = await atTheDoor(system);
  system.clock.set('2026-12-20T06:15:01Z');

  expect((await scan(operator, id, hanasCard)).body.record.status).toBe('late');
});

test('the card of a Learner still works once they are a Member', async ({ system }) => {
  const { officer, operator, id, yonas, yonasCard } = await atTheDoor(system);
  const memberNumber = await fileForm(officer, yonas, FIRST_SEMESTER);

  expect((await scan(operator, id, yonasCard)).body).toMatchObject({
    outcome: 'checked_in',
    person: { id: yonas, memberNumber },
  });
});

describe('a repeat', () => {
  test('says when the first was, and is not counted', async ({ system }) => {
    const { operator, id, hanasCard } = await atTheDoor(system);
    const first = (await scan(operator, id, hanasCard)).body;
    system.clock.advance({ minutes: 40 });

    const { status, body } = await scan(operator, id, hanasCard);

    expect([status, body]).toEqual([200, { ...first, isRepeat: true }]);
    expect((await operator.get(`${SESSIONS}/${id}`)).body).toMatchObject({ present: 1, late: 0 });
    expect(await auditEntries(system, 'attendance.person_checked_in')).toHaveLength(1);
  });

  test('is one also when the first check-in was by name, or the second is', async ({ system }) => {
    const { operator, id, hana, yonas, hanasCard, yonasCard } = await atTheDoor(system);
    const byName = await checkIn(operator, id, hana);
    const byCard = (await scan(operator, id, yonasCard)).body;

    expect((await scan(operator, id, hanasCard)).body).toMatchObject({
      isRepeat: true,
      record: byName.record,
    });
    expect(await checkIn(operator, id, yonas)).toMatchObject({
      isRepeat: true,
      record: byCard.record,
    });
  });

  test('two operators who scan the same card at once make one record', async ({ system }) => {
    const { operator, id, hanasCard } = await atTheDoor(system);
    const other = await signInWith(system, { role: 'attendance_operator' });

    const answers = await whileChangesWait(system, 2, () =>
      [operator, other].map((browser) => scan(browser, id, hanasCard)),
    );

    expect(answers.map(({ status }) => status)).toEqual([200, 200]);
    expect(answers.map(({ body }) => body.isRepeat).sort()).toEqual([false, true]);
    expect(answers[0]!.body.record).toEqual(answers[1]!.body.record);
    expect((await operator.get(`${SESSIONS}/${id}/people`)).body.items).toHaveLength(1);
    expect(await auditEntries(system, 'attendance.person_checked_in')).toHaveLength(1);
  });
});

describe('a refused card', () => {
  test('that was cancelled is refused with the name of its owner', async ({ system }) => {
    const { officer, operator, id, hana, hanasCard } = await atTheDoor(system);
    await cancel(officer, hana, (await cardOf(officer, hana)).code.id);

    const { status, body } = await scan(operator, id, hanasCard);

    expect([status, body]).toEqual([
      200,
      {
        outcome: 'refused',
        reason: 'card_cancelled',
        person: {
          id: hana,
          givenName: 'Hana',
          fatherName: 'Dawit',
          grandfatherName: 'Alemu',
          memberNumber: null,
          sectionId: expect.any(String),
        },
        record: null,
      },
    ]);
    expect((await operator.get(`${SESSIONS}/${id}`)).body.present).toBe(0);
    const [next] = await codesOf(officer, hana);
    expect((await scan(operator, id, next)).body.outcome).toBe('checked_in');
  });

  test('of a Terminated Member is refused with the name', async ({ system }) => {
    const { officer, operator, id, yonas, yonasCard } = await atTheDoor(system);
    await fileForm(officer, yonas, FIRST_SEMESTER);
    const hrHead = await signInAsHrHead(system);
    await record(hrHead, yonas, await termination(hrHead, '2026-12-20'));

    expect((await scan(operator, id, yonasCard)).body).toMatchObject({
      outcome: 'refused',
      reason: 'member_terminated',
      person: { id: yonas, givenName: 'Yonas' },
    });
    expect((await operator.get(`${SESSIONS}/${id}`)).body.present).toBe(0);
  });

  test('is judged by the Status on the day of the Session', async ({ system }) => {
    const { officer, operator, id, yonas, yonasCard } = await atTheDoor(system);
    await fileForm(officer, yonas, FIRST_SEMESTER);
    const hrHead = await signInAsHrHead(system);
    await record(hrHead, yonas, await termination(hrHead, '2026-12-21'));
    const programId = await createProgram(system, 'Bible study', [YOUTH]);

    expect((await scan(operator, id, yonasCard)).body.outcome).toBe('checked_in');
    system.clock.set('2026-12-21T06:00:00Z');
    const next = await openSession(operator, programId, { date: '2026-12-21' });
    expect((await scan(operator, next, yonasCard)).body.reason).toBe('member_terminated');
  });

  test('says when its owner was recorded already, if they were', async ({ system }) => {
    const { officer, operator, id, hana, yonas, yonasCard, hanasCard } = await atTheDoor(system);
    await fileForm(officer, yonas, FIRST_SEMESTER);
    await cancel(officer, hana, (await cardOf(officer, hana)).code.id);
    const [hanasNext] = await codesOf(officer, hana);
    const [first, second] = [
      (await scan(operator, id, hanasNext)).body.record,
      (await scan(operator, id, yonasCard)).body.record,
    ];
    const hrHead = await signInAsHrHead(system);
    await record(hrHead, yonas, await termination(hrHead, '2026-12-20'));
    system.clock.advance({ minutes: 40 });

    expect((await scan(operator, id, hanasCard)).body).toMatchObject({
      ...{ outcome: 'refused', reason: 'card_cancelled', person: { id: hana } },
      record: { ...first, recordedAt: '2026-12-20T05:55:00.000Z' },
    });
    expect((await scan(operator, id, yonasCard)).body).toMatchObject({
      ...{ outcome: 'refused', reason: 'member_terminated', person: { id: yonas } },
      record: second,
    });
    expect((await operator.get(`${SESSIONS}/${id}`)).body).toMatchObject({ present: 2, late: 0 });
    expect(await auditEntries(system, 'attendance.person_checked_in')).toHaveLength(2);
  });

  test('of someone who is only a relative of others does not say whose it is', async ({
    system,
  }) => {
    const { operator, id, hana, hanasCard } = await atTheDoor(system);
    // No card can be printed for them, so this gives them Hana's.
    await queryAsOwner(
      system.database,
      `UPDATE cards.code SET person_id = (SELECT id FROM people.person WHERE given_name = 'Sara')
       WHERE person_id = '${hana}'`,
    );

    const { status, body } = await scan(operator, id, hanasCard);

    expect([status, body]).toEqual([
      200,
      { outcome: 'refused', reason: 'not_registered', person: null, record: null },
    ]);
  });

  test('that nobody ever had is refused, whatever it says', async ({ system }) => {
    const { operator, id, hanasCard } = await atTheDoor(system);

    for (const text of [
      'A'.repeat(26),
      hanasCard.toLowerCase(),
      ` ${hanasCard}`,
      '',
      'https://example.org/\n\u0000',
      'x'.repeat(7089),
    ]) {
      const { status, body } = await scan(operator, id, text);
      expect([status, body]).toEqual([
        200,
        { outcome: 'refused', reason: 'card_unknown', person: null, record: null },
      ]);
    }
    for (const text of [undefined, null, 7, 'x'.repeat(7090)]) {
      const { status, body } = await scan(operator, id, text);
      expect([status, body.code]).toEqual([400, 'app.invalid_request']);
    }
  });
});

test('a Suspended Member is checked in, and the operator is told', async ({ system }) => {
  const { officer, operator, id, hana, hanasCard } = await atTheDoor(system);
  await fileForm(officer, hana, CHILD_FORM);
  const hrHead = await signInAsHrHead(system);
  await record(hrHead, hana, suspension('2026-12-20', '2027-01-08'));

  const { body } = await scan(operator, id, hanasCard);

  expect(body).toMatchObject({ outcome: 'checked_in', isRepeat: false, isSuspended: true });
  // Also when they are checked in by name, and only that one word of their standing.
  const byName = await checkIn(operator, id, hana);
  expect(byName).toMatchObject({ isRepeat: true, isSuspended: true });
  expect(JSON.stringify([body, byName])).not.toMatch(/disturbed|MC.31|"category"/i);
});

test('no card is taken while the Session is not open, and nobody is named', async ({ system }) => {
  const { officer, operator, id, hana, hanasCard } = await atTheDoor(system);
  await cancel(officer, hana, (await cardOf(officer, hana)).code.id);
  const programId = await createProgram(system, 'Feast');
  const scheduled = await createSession(operator, programId);
  const evening = await openSession(operator, programId, { time: '08:00' });
  system.clock.set('2026-12-20T06:00:00Z');
  await closeSession(operator, id);

  expect(answer(await scan(operator, scheduled, hanasCard))).toEqual([
    409,
    'attendance.session_not_open',
  ]);
  expect(answer(await scan(operator, id, hanasCard))).toEqual([409, 'attendance.session_not_open']);
  system.clock.set('2026-12-20T17:00:01Z');
  expect(answer(await scan(operator, evening, hanasCard))).toEqual([409, 'attendance.too_late']);
  expect(answer(await scan(operator, crypto.randomUUID(), hanasCard))).toEqual([
    404,
    'attendance.session_not_found',
  ]);
});

const answer = ({
  status,
  body,
}: {
  status: number;
  body: { code?: string; message?: string };
}) => {
  expect(JSON.stringify(body)).not.toContain('Hana');
  return [status, body.code];
};

describe('a Section Head', () => {
  test('scans the cards of the own Section at the own Session', async ({ system }) => {
    const { yonas, yonasCard } = await atTheDoor(system);
    const head = await signInWith(system, { role: 'section_head', sectionId: YOUTH });
    const id = await openSession(head, await createProgram(system, 'Bible study', [YOUTH]));

    expect((await scan(head, id, yonasCard)).body).toMatchObject({
      outcome: 'checked_in',
      person: { id: yonas },
    });
  });

  test('does not learn whose card of another Section it is, nor what is wrong with it', async ({
    system,
  }) => {
    const { officer, operator, hana, hanasCard } = await atTheDoor(system);
    const head = await signInWith(system, { role: 'section_head', sectionId: YOUTH });
    const id = await openSession(head, await createProgram(system, 'Bible study', [YOUTH]));
    // Even if someone else has checked them in before.
    await scan(operator, id, hanasCard);

    const working = await scan(head, id, hanasCard);
    await fileForm(officer, hana, CHILD_FORM);
    const hrHead = await signInAsHrHead(system);
    await record(hrHead, hana, await termination(hrHead, '2026-12-20'));
    const terminated = await scan(head, id, hanasCard);
    await cancel(officer, hana, (await cardOf(officer, hana)).code.id);
    const cancelled = await scan(head, id, hanasCard);

    expect(answer(working)).toEqual([403, 'app.no_access']);
    expect(terminated.body).toEqual(working.body);
    expect(cancelled.body).toEqual(working.body);
    const refusals = await auditEntries(system, 'identity.access_refused');
    expect(refusals).toMatchObject(
      Array(3).fill({ person_id: hana, details: { path: '/api/attendance/sessions/:id/scans' } }),
    );
  });
});

test('what was scanned is kept nowhere', async ({ system }) => {
  const { officer, operator, id, hanasCard } = await atTheDoor(system);
  await scan(operator, id, hanasCard);
  await scan(operator, id, 'somebody-elses-ticket');
  await scan(officer, id, hanasCard);

  const kept = JSON.stringify([
    await auditEntries(system),
    (await operator.get(`${SESSIONS}/${id}/people`)).body,
  ]);
  expect(kept).not.toContain(hanasCard);
  expect(kept).not.toContain('somebody-elses-ticket');
});
