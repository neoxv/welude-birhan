import type { SessionPeople } from '@wbssms/shared/attendance';
import pg from 'pg';
import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import {
  checkIn,
  close,
  closeSession,
  correct,
  createProgram,
  openSession,
} from '../support/attendance.ts';
import { untilWaiting, whileChangesWait } from '../support/audit.ts';
import type { TestClient } from '../support/client.ts';
import { leave, record, signInAsHrHead } from '../support/decisions.ts';
import { ExampleMergeModule } from '../support/example-merge.ts';
import { HONORARY_FORM, PERMANENT_FORM, registerMember } from '../support/membership.ts';
import { register, YONAS } from '../support/people.ts';
import { queryAsOwner } from '../support/postgres.ts';
import { startTestSystem, type TestSystem } from '../support/system.ts';
import { CHILDREN, signInWith, YOUTH } from '../support/users.ts';

/** What the attendance module offers to the others, asked for by the example merge. */

let system: TestSystem;
let officer: TestClient;
beforeEach(async () => {
  system = await startTestSystem({ modules: [ExampleMergeModule] });
  officer = await signInWith(system, { role: 'hr_officer' });
});
afterEach(() => system.stop());

/** The attendance of everyone at a Session, by given name. */
async function at(browser: TestClient, sessionId: string) {
  const { items } = (await browser.get(`/api/attendance/sessions/${sessionId}/people`))
    .body as SessionPeople;
  return Object.fromEntries(
    items.map(({ person, record, corrections }) => [
      person.givenName,
      [record?.status ?? null, corrections?.made.length],
    ]),
  );
}

test('all attendance of one person moves to another, also of closed and locked Sessions', async () => {
  const twice = await register(officer, { ...YONAS, givenName: 'Twice' });
  const stays = await register(officer, { ...YONAS, givenName: 'Stays' });
  const lesson = await createProgram(system, 'Bible study', [YOUTH]);
  const liturgy = await createProgram(system, 'Sunday liturgy');
  const session = async (programId: string, time: string, ...came: string[]) => {
    const id = await openSession(officer, programId, { time });
    for (const personId of came) {
      await checkIn(officer, id, personId);
      system.clock.advance({ minutes: 1 });
    }
    await closeSession(officer, id);
    return id;
  };
  const onlyOne = await session(liturgy, '08:00', twice);
  const oneCame = await session(lesson, '08:00', twice);
  const otherCame = await session(lesson, '09:00', stays);
  const bothCame = await session(lesson, '10:00', twice, stays);
  const nobodyCame = await session(lesson, '11:00');
  await correct(officer, oneCame, twice, 'present');
  system.clock.set('2027-02-01T09:00:00Z');
  const viewer = await signInWith(system, { role: 'hr_officer' });
  const first = (await viewer.get(`/api/attendance/sessions/${bothCame}/people`)).body.items[1];

  const { status } = await viewer.post(`/api/example-merge/${twice}/into/${stays}`);

  expect(status).toBe(204);
  expect(await at(viewer, onlyOne)).toEqual({ Stays: ['late', 0] });
  // Of two records, the one of who came is kept, with its corrections.
  expect(await at(viewer, oneCame)).toEqual({ Stays: ['present', 1] });
  for (const id of [otherCame, bothCame]) {
    expect(await at(viewer, id)).toEqual({ Stays: ['late', 0] });
  }
  expect(await at(viewer, nobodyCame)).toEqual({ Stays: ['absent', 0] });
  // Nobody is counted twice, and the earlier check-in is the one that counts.
  const both = await viewer.get(`/api/attendance/sessions/${bothCame}`);
  expect(both.body).toMatchObject({ state: 'locked', late: 1, closing: { didNotCome: 0 } });
  expect(first.person.givenName).toBe('Twice');
  const [kept] = (await viewer.get(`/api/attendance/sessions/${bothCame}/people`)).body.items;
  expect(kept).toMatchObject({ person: { id: stays }, record: first.record });
});

describe('of two records at the same Session', () => {
  /** Closes a Session for Youth that began at 09:00, and at 12:00 has these people. */
  async function lesson(...came: string[]) {
    const id = await openSession(officer, await createProgram(system, 'Bible study', [YOUTH]));
    for (const personId of came) await checkIn(officer, id, personId);
    system.clock.advance({ minutes: 30 });
    await closeSession(officer, id);
    return id;
  }
  const learner = (givenName: string) => register(officer, { ...YONAS, givenName });
  const corrected = async (
    id: string,
    personId: string,
    ...as: Parameters<typeof correct>[3][]
  ) => {
    for (const status of as) {
      system.clock.advance({ minutes: 1 });
      expect((await correct(officer, id, personId, status)).status).toBe(204);
    }
  };
  const merge = async (from: string, to: string) =>
    expect((await officer.post(`/api/example-merge/${from}/into/${to}`)).status).toBe(204);

  test('the survivor was expected if either was, in the Section of that one', async () => {
    const guest = async (givenName: string) =>
      (await registerMember(officer, { ...YONAS, givenName }, HONORARY_FORM)).id;
    const pairs = [
      [await learner('Missing'), await guest('Came')],
      [await guest('Guest'), await learner('Expected')],
    ] as const;
    const id = await lesson(pairs[0][1], pairs[1][0]);
    // An Honorary Member of another Section, as it is stored with the record.
    await queryAsOwner(
      system.database,
      `UPDATE attendance.record SET section_id = '${CHILDREN}' WHERE NOT is_expected`,
    );

    for (const [from, to] of pairs) {
      await merge(from, to);

      const [kept] = await queryAsOwner(
        system.database,
        `SELECT status, is_expected, section_id FROM attendance.record
         WHERE session_id = '${id}' AND person_id = '${to}'`,
      );
      expect(kept).toEqual({ status: 'late', is_expected: true, section_id: YOUTH });
    }
  });

  test('a correction to have come beats a check-in, and the last one an earlier one', async () => {
    const late = await learner('Late');
    const right = await learner('Right');
    const alsoLate = await learner('Alsolate');
    const alsoRight = await learner('Alsoright');
    const first = await learner('First');
    const last = await learner('Last');
    const id = await lesson(late, alsoLate);
    await corrected(id, right, 'present');
    await corrected(id, alsoRight, 'present');
    await corrected(id, first, 'present');
    await corrected(id, last, 'late');

    await merge(late, right);
    await merge(alsoRight, alsoLate);
    await merge(last, first);

    expect(await at(officer, id)).toMatchObject({
      Right: ['present', 1],
      Alsolate: ['present', 1],
      First: ['late', 1],
    });
  });

  test('whoever came is kept, though the other was corrected not to have come', async () => {
    const [mistaken, came] = [await learner('Mistaken'), await learner('Came')];
    const id = await lesson(mistaken, came);
    await corrected(id, mistaken, 'absent');

    await merge(mistaken, came);

    expect(await at(officer, id)).toMatchObject({ Came: ['late', 0] });
  });

  test('of two who did not come, the one who was corrected is kept', async () => {
    const away = (await registerMember(officer, { ...YONAS, givenName: 'Away' }, PERMANENT_FORM))
      .id;
    const absent = await learner('Absent');
    const id = await lesson();
    await record(await signInAsHrHead(system), away, leave('2026-12-20'));
    await corrected(id, away, 'excused');

    await merge(away, absent);

    expect(await at(officer, id)).toEqual({ Absent: ['excused', 1] });
  });
});

describe('a merge at the same moment', () => {
  /** An open Session for Youth, and two records of one person in it. */
  async function lesson() {
    const from = await register(officer, { ...YONAS, givenName: 'From' });
    const to = await register(officer, { ...YONAS, givenName: 'To' });
    const id = await openSession(officer, await createProgram(system, 'Bible study', [YOUTH]));
    const merge = () => officer.post(`/api/example-merge/${from}/into/${to}`);
    return { id, from, to, merge };
  }
  const scan = (id: string, personId: string) =>
    officer.post(`/api/attendance/sessions/${id}/check-ins`, { personId, reason: 'lost' });
  const statuses = (answers: { status: number }[]) => answers.map(({ status }) => status);

  test('waits for a closing, and nobody is Absent twice', async () => {
    const { id, merge } = await lesson();

    const answers = await whileChangesWait(system, 2, (waiting) => [
      close(officer, id),
      waiting(1).then(merge),
    ]);

    expect(statuses(answers)).toEqual([200, 204]);
    // The other record says nothing any more.
    expect(await at(officer, id)).toEqual({ To: ['absent', 0] });
  });

  test('holds up a closing that comes later, which then sees what it made', async () => {
    const { id, from, merge } = await lesson();
    await checkIn(officer, id, from);
    const owner = new pg.Client({ connectionString: system.database.ownerUrl });
    await owner.connect();
    try {
      // Holds up the merge in the middle.
      await owner.query('BEGIN');
      await owner.query('SELECT 1 FROM attendance.record WHERE person_id = $1 FOR UPDATE', [from]);
      const merging = merge();
      await untilWaiting(owner, 1);
      const closing = close(officer, id);
      await untilWaiting(owner, 2);
      await owner.query('COMMIT');

      expect(statuses(await Promise.all([merging, closing]))).toEqual([204, 200]);
    } finally {
      await owner.end();
    }
    // This example leaves the other person on the Roster, which a real merge does not.
    expect(await at(officer, id)).toMatchObject({ To: ['late', 0] });
  });

  test.each(['from', 'to'] as const)(
    'waits for a check-in of the same person, on record as `%s`',
    async (who) => {
      const { id, merge, ...people } = await lesson();
      // The other one is on record already.
      await checkIn(officer, id, people[who === 'from' ? 'to' : 'from']);

      const answers = await whileChangesWait(system, 2, (waiting) => [
        scan(id, people[who]),
        waiting(1).then(merge),
      ]);

      expect(statuses(answers)).toEqual([200, 204]);
      expect((await officer.get(`/api/attendance/sessions/${id}`)).body).toMatchObject({ late: 1 });
      expect(await at(officer, id)).toEqual({ From: [null, undefined], To: ['late', undefined] });
    },
  );
});
