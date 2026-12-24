import { describe, expect } from 'vitest';
import pg from 'pg';
import { auditEntries, untilWaiting, whileChangesWait } from '../support/audit.ts';
import {
  checkIn,
  CLOSE,
  closeSession,
  createProgram,
  createSession,
  openSession,
} from '../support/attendance.ts';
import { record, signInAsHrHead, termination } from '../support/decisions.ts';
import { familyOf } from '../support/family.ts';
import { CHILD_FORM, fileForm, FIRST_SEMESTER } from '../support/membership.ts';
import { bornOn, HANA, register, YONAS } from '../support/people.ts';
import { queryAsOwner } from '../support/postgres.ts';
import type { TestSystem } from '../support/system.ts';
import { test } from '../support/test.ts';
import { CHILDREN, signInWith, YOUTH } from '../support/users.ts';

const SESSIONS = '/api/attendance/sessions';

/** An open Session of an open Program at 09:00 in Addis Ababa, with an operator and two Learners. */
async function openedSession(system: TestSystem) {
  const officer = await signInWith(system, { role: 'records_officer' });
  const [hana, yonas] = [await register(officer, HANA), await register(officer, YONAS)];
  const operator = await signInWith(system, { role: 'attendance_operator' });
  const id = await openSession(operator, await createProgram(system, 'Sunday liturgy'));
  return { operator, id, hana, yonas };
}

test('someone is checked in by name with a reason, and who did it is kept', async ({ system }) => {
  system.clock.set('2026-12-20T05:55:00Z');
  const { operator, id, hana } = await openedSession(system);
  const { user } = (await operator.get('/api/session')).body;

  const { status, body } = await operator.post(`${SESSIONS}/${id}/check-ins`, {
    personId: hana,
    reason: 'no_card',
  });

  const record = {
    status: 'present',
    recordedAt: '2026-12-20T05:55:00.000Z',
    method: 'name',
    reason: 'no_card',
    recordedBy: user.username,
  };
  expect([status, body]).toEqual([
    200,
    {
      person: {
        id: hana,
        givenName: 'Hana',
        fatherName: 'Dawit',
        grandfatherName: 'Alemu',
        memberNumber: null,
        sectionId: CHILDREN,
      },
      record,
      isRepeat: false,
    },
  ]);
  expect((await operator.get(`${SESSIONS}/${id}/people`)).body.items).toEqual([
    { person: body.person, isExpected: false, record },
  ]);
  expect(await auditEntries(system, 'attendance.person_checked_in')).toMatchObject([
    {
      actor_id: user.id,
      record_type: 'attendance.record',
      person_id: hana,
      changes: {
        sessionId: { old: null, new: id },
        method: { old: null, new: 'name' },
        // As with the rest of a person's standing, the log says only that there is a value.
        status: { sensitive: true },
        reason: { sensitive: true },
      },
    },
  ]);
});

test('a check-in needs a reason and someone in the register', async ({ system }) => {
  const { operator, id, hana } = await openedSession(system);
  const attempt = async (body: object) => {
    const answer = await operator.post(`${SESSIONS}/${id}/check-ins`, body);
    return [answer.status, answer.body.code];
  };

  for (const reason of [undefined, null, '', 'bored']) {
    expect(await attempt({ personId: hana, reason })).toEqual([400, 'app.invalid_request']);
  }
  expect(await attempt({ personId: crypto.randomUUID(), reason: 'lost' })).toEqual([
    404,
    'people.person_not_found',
  ]);
  expect((await operator.get(`${SESSIONS}/${id}`)).body.present).toBe(0);
});

test('someone who is neither Learner nor Member is refused, without their name', async ({
  system,
}) => {
  const { operator, id, hana } = await openedSession(system);
  const officer = await signInWith(system, { role: 'records_officer' });
  // Hana's guardian, who is on record only for her.
  const [sara] = (await familyOf(officer, hana)).relatives;

  const { status, body } = await operator.post(`${SESSIONS}/${id}/check-ins`, {
    personId: sara.personId,
    reason: 'lost',
  });

  expect([status, body.code]).toEqual([409, 'attendance.not_registered']);
  expect(JSON.stringify(body)).not.toMatch(/Sara|Girma|Wolde/);
  expect((await operator.get(`${SESSIONS}/${id}/people`)).body.items).toEqual([]);
});

test('a child too young for a Section, and someone registered during the Session, can come', async ({
  system,
}) => {
  system.clock.set('2026-12-20T19:00:00Z');
  const officer = await signInWith(system, { role: 'records_officer' });
  const operator = await signInWith(system, { role: 'attendance_operator' });
  const programId = await createProgram(system, 'Vigil');
  const id = await openSession(operator, programId, { time: '22:00' });
  const baby = await register(officer, bornOn(HANA, '2025-01-01'));
  // After midnight at the school, so on the day after that of the Session.
  system.clock.set('2026-12-20T22:00:00Z');
  const yonas = await register(officer, YONAS);

  for (const personId of [baby, yonas]) {
    expect((await checkIn(operator, id, personId)).record.status).toBe('late');
  }
});

describe('late', () => {
  /** The status of someone who is checked in at this time to the Session that began at 09:00. */
  async function statusAt(system: TestSystem, now: string) {
    const { operator, id, hana } = await openedSession(system);
    system.clock.set(now);
    const { body } = await operator.post(`${SESSIONS}/${id}/check-ins`, {
      personId: hana,
      reason: 'forgotten',
    });
    const { present, late } = (await operator.get(`${SESSIONS}/${id}`)).body;
    expect({ present, late }).toEqual(
      body.record.status === 'late' ? { present: 0, late: 1 } : { present: 1, late: 0 },
    );
    return body.record.status;
  }

  test.for([
    { now: '2026-12-20T05:50:00Z', status: 'present' },
    { now: '2026-12-20T06:15:00Z', status: 'present' },
    { now: '2026-12-20T06:15:01Z', status: 'late' },
  ])('15 minutes are allowed: at $now they are $status', async ({ now, status }, { system }) => {
    system.clock.set('2026-12-20T05:50:00Z');
    expect(await statusAt(system, now)).toBe(status);
  });

  test('the grace period is the one that applies now', async ({ system }) => {
    system.clock.set('2026-12-20T05:50:00Z');
    const administrator = await system.signInAsAdministrator();
    await administrator.patch('/api/settings/thresholds', { lateGraceMinutes: 0 });
    expect(await statusAt(system, '2026-12-20T06:00:01Z')).toBe('late');
  });
});

describe('one record for each person and Session', () => {
  test('a repeat gives the first time and changes nothing', async ({ system }) => {
    const { operator, id, hana } = await openedSession(system);
    const first = await checkIn(operator, id, hana);
    system.clock.advance({ minutes: 20 });
    const other = await signInWith(system, { role: 'hr_officer' });

    const { status, body } = await other.post(`${SESSIONS}/${id}/check-ins`, {
      personId: hana,
      reason: 'lost',
    });

    expect([status, body]).toEqual([200, { ...first, isRepeat: true }]);
    expect((await operator.get(`${SESSIONS}/${id}`)).body).toMatchObject({ present: 0, late: 1 });
    expect(await auditEntries(system, 'attendance.person_checked_in')).toHaveLength(1);
  });

  test('two operators at the same moment make one record', async ({ system }) => {
    const { operator, id, hana } = await openedSession(system);
    const other = await signInWith(system, { role: 'attendance_operator' });

    const answers = await whileChangesWait(system, 2, () =>
      [operator, other].map((browser) => checkIn(browser, id, hana)),
    );

    expect(answers.map(({ isRepeat }) => isRepeat).sort()).toEqual([false, true]);
    expect(answers[0]!.record).toEqual(answers[1]!.record);
    expect((await operator.get(`${SESSIONS}/${id}/people`)).body.items).toHaveLength(1);
    expect(await auditEntries(system, 'attendance.person_checked_in')).toHaveLength(1);
  });

  test('the database itself refuses a second one', async ({ system }) => {
    const { operator, id, hana } = await openedSession(system);
    await checkIn(operator, id, hana);

    await expect(
      queryAsOwner(
        system.database,
        `INSERT INTO attendance.record
         SELECT gen_random_uuid(), session_id, person_id, 'late', recorded_at, recorded_by,
                recorded_by_username, method, reason
         FROM attendance.record`,
      ),
    ).rejects.toThrow('record_once_per_person');
  });

  test('another Session has a record of its own', async ({ system }) => {
    const { operator, hana } = await openedSession(system);
    const next = await openSession(operator, await createProgram(system, 'Bible study', [YOUTH]));

    expect((await checkIn(operator, next, hana)).isRepeat).toBe(false);
  });
});

describe('a Terminated Member', () => {
  const refused = [409, 'attendance.member_terminated'];

  test('is found by name but not checked in, and the operator learns why', async ({ system }) => {
    const { operator, id, yonas } = await openedSession(system);
    const officer = await signInWith(system, { role: 'records_officer' });
    await fileForm(officer, yonas, FIRST_SEMESTER);
    const hrHead = await signInAsHrHead(system);
    await record(hrHead, yonas, await termination(hrHead, '2026-12-20'));

    const { items } = (await operator.get(`${SESSIONS}/${id}/name-search?name=yonas`)).body;
    expect(items).toMatchObject([{ id: yonas }]);
    const attempt = await operator.post(`${SESSIONS}/${id}/check-ins`, {
      personId: yonas,
      reason: 'lost',
    });

    expect([attempt.status, attempt.body.code]).toEqual(refused);
    expect((await operator.get(`${SESSIONS}/${id}/people`)).body.items).toEqual([]);
    expect(await auditEntries(system, 'attendance.person_checked_in')).toEqual([]);
  });

  test('is judged by the Status on the day of the Session', async ({ system }) => {
    const { operator, id, yonas } = await openedSession(system);
    const officer = await signInWith(system, { role: 'records_officer' });
    await fileForm(officer, yonas, FIRST_SEMESTER);
    const hrHead = await signInAsHrHead(system);
    await record(hrHead, yonas, await termination(hrHead, '2026-12-21'));
    const programId = await createProgram(system, 'Bible study', [YOUTH]);
    expect((await checkIn(operator, id, yonas)).isRepeat).toBe(false);

    system.clock.set('2026-12-21T06:00:00Z');
    const next = await openSession(operator, programId, { date: '2026-12-21' });
    const { status, body } = await operator.post(`${SESSIONS}/${next}/check-ins`, {
      personId: yonas,
      reason: 'lost',
    });
    expect([status, body.code]).toEqual(refused);
  });

  test('of another Section is refused to a Section Head without a word of why', async ({
    system,
  }) => {
    const { hana } = await openedSession(system);
    const officer = await signInWith(system, { role: 'records_officer' });
    await fileForm(officer, hana, CHILD_FORM);
    const hrHead = await signInAsHrHead(system);
    await record(hrHead, hana, await termination(hrHead, '2026-12-20'));
    const head = await signInWith(system, { role: 'section_head', sectionId: YOUTH });
    const id = await openSession(head, await createProgram(system, 'Bible study', [YOUTH]));

    const { status, body } = await head.post(`${SESSIONS}/${id}/check-ins`, {
      personId: hana,
      reason: 'lost',
    });

    expect([status, body.code]).toEqual([403, 'app.no_access']);
  });
});

describe('the name search', () => {
  test('finds people by any part of their name, with name, number and Section only', async ({
    system,
  }) => {
    const { operator, id, hana } = await openedSession(system);
    const officer = await signInWith(system, { role: 'records_officer' });
    await register(officer, { ...HANA, givenName: 'Gebre', fatherName: 'G/Mariam' });
    const memberNumber = await fileForm(officer, hana, CHILD_FORM);
    const search = async (name: string) => {
      const { status, body } = await operator.get(
        `${SESSIONS}/${id}/name-search?${new URLSearchParams({ name })}`,
      );
      expect(status).toBe(200);
      return body.items.map(({ givenName }: { givenName: string }) => givenName);
    };

    expect((await operator.get(`${SESSIONS}/${id}/name-search?name=hana`)).body).toEqual({
      items: [
        {
          id: hana,
          givenName: 'Hana',
          fatherName: 'Dawit',
          grandfatherName: 'Alemu',
          memberNumber,
          sectionId: expect.any(String),
        },
      ],
      hasMore: false,
    });
    expect(await search('  ALEMU  ha ')).toEqual(['Hana']);
    expect(await search('alemu')).toEqual(['Gebre', 'Hana']);
    expect(await search('mariam')).toEqual(['Gebre']);
    expect(await search('Hana Tesfaye')).toEqual([]);
    // Hana's guardian, who is on record only for her.
    expect(await search('sara')).toEqual([]);
    // These mean something to the database, and nothing here.
    for (const sign of ['%%', '__', '\\\\']) expect(await search(sign)).toEqual([]);
    // Single letters narrow a search down, but alone they would list nearly everyone.
    expect(await search('h alemu')).toEqual(['Hana']);
    for (const wrong of ['', ' ', 'h ', 'a a', 'h d a', 'hana%00']) {
      const { status } = await operator.get(`${SESSIONS}/${id}/name-search?name=${wrong}`);
      expect(status).toBe(400);
    }
  });

  test('gives the first 20 in order and says that there are more', async ({ system }) => {
    const { operator, id } = await openedSession(system);
    const officer = await signInWith(system, { role: 'records_officer' });
    for (let index = 0; index < 21; index += 1) {
      const givenName = `Abel${String.fromCharCode(97 + ((index * 5) % 21))}`;
      await register(officer, { ...HANA, givenName });
    }

    const { body } = await operator.get(`${SESSIONS}/${id}/name-search?name=abel`);

    expect(body.hasMore).toBe(true);
    const names = body.items.map(({ givenName }: { givenName: string }) => givenName);
    expect(names).toHaveLength(20);
    expect([names[0], names.at(-1)]).toEqual(['Abela', 'Abelt']);
  });
});

test('each name search is logged with how many it found, and not with the name', async ({
  system,
}) => {
  const { operator, id } = await openedSession(system);
  const { user } = (await operator.get('/api/session')).body;

  await operator.get(`${SESSIONS}/${id}/name-search?name=hana`);
  await operator.get(`${SESSIONS}/${id}/name-search?name=nobody`);

  const entries = await auditEntries(system, 'attendance.people_searched');
  expect(entries).toMatchObject([
    { actor_id: user.id, record_type: 'attendance.session', record_id: id, person_id: null },
    { actor_id: user.id, record_type: 'attendance.session', record_id: id, person_id: null },
  ]);
  expect(entries.map(({ details }) => details)).toEqual([{ results: 1 }, { results: 0 }]);
  expect(JSON.stringify(entries)).not.toMatch(/hana|nobody/i);
});

describe('only while the Session is open', () => {
  const refused = [409, 'attendance.session_not_open'];

  test('nobody is found or checked in before it opens or after it closes', async ({ system }) => {
    const { operator, id, hana, yonas } = await openedSession(system);
    await checkIn(operator, id, yonas);
    const scheduled = await createSession(operator, await createProgram(system, 'Feast'));
    await closeSession(system, id);

    for (const sessionId of [scheduled, id]) {
      for (const { status, body } of [
        await operator.get(`${SESSIONS}/${sessionId}/name-search?name=hana`),
        await operator.post(`${SESSIONS}/${sessionId}/check-ins`, {
          personId: hana,
          reason: 'lost',
        }),
      ]) {
        expect([status, body.code]).toEqual(refused);
        expect(body.items).toBeUndefined();
      }
    }
    expect((await operator.get(`${SESSIONS}/${id}`)).body.present).toBe(0);
    expect((await operator.get(`${SESSIONS}/${id}`)).body.late).toBe(1);
  });

  test('what arrives while it is closing waits, and is then refused', async ({ system }) => {
    const { operator, id, hana } = await openedSession(system);
    const owner = new pg.Client({ connectionString: system.database.ownerUrl });
    await owner.connect();
    try {
      await owner.query(`BEGIN; ${CLOSE} '${id}'`);
      const search = operator.get(`${SESSIONS}/${id}/name-search?name=hana`);
      const check = operator.post(`${SESSIONS}/${id}/check-ins`, {
        personId: hana,
        reason: 'lost',
      });
      await untilWaiting(owner, 2);
      await owner.query('COMMIT');

      for (const { status, body } of await Promise.all([search, check])) {
        expect([status, body.code]).toEqual(refused);
      }
      expect((await operator.get(`${SESSIONS}/${id}`)).body).toMatchObject({ present: 0, late: 0 });
    } finally {
      await owner.end();
    }
  });
});
