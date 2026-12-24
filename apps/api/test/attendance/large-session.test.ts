import { afterAll, beforeAll, expect, test } from 'vitest';
import { checkIn, close, createProgram, openSession } from '../support/attendance.ts';
import type { TestClient } from '../support/client.ts';
import { queryAsOwner } from '../support/postgres.ts';
import { startTestSystem, type TestSystem } from '../support/system.ts';
import { signInWith, YOUTH } from '../support/users.ts';

/** Closing a Session with a large Roster while people are still being checked in. */

const ROSTER = 1_500;
/** It takes some 150 ms on a computer of 2024. */
const TARGET_MS = 2_000;

let system: TestSystem;
let operator: TestClient;
beforeAll(async () => {
  system = await startTestSystem();
  operator = await signInWith(system, { role: 'attendance_operator' });
  await queryAsOwner(
    system.database,
    `INSERT INTO people.person
       (id, given_name, father_name, grandfather_name, gender, birth_date, birth_date_precision, phones, skill_ids, learner_from, registered_at)
     SELECT gen_random_uuid(), 'Person' || translate(n::text, '0123456789', 'abcdefghij'), 'Example', 'Woldegiorgis', 'female', '2006-01-01', 'day', '{}', '{}', '2026-01-01', now()
     FROM generate_series(1, ${ROSTER}) n;
     INSERT INTO people.section_period (id, person_id, section_id, starts_on)
     SELECT gen_random_uuid(), id, '${YOUTH}', '2026-01-01' FROM people.person;
     ANALYZE;`,
  );
});
afterAll(() => system.stop());

test('everyone has one record, whether they were checked in before or refused after', async () => {
  const id = await openSession(operator, await createProgram(system, 'Bible study', [YOUTH]));
  const { items } = (await operator.get(`/api/attendance/sessions/${id}/people`)).body;
  const ids = items.map(({ person }: { person: { id: string } }) => person.id) as string[];
  expect(ids).toHaveLength(ROSTER);
  await checkIn(operator, id, ids[0]!);

  // Two close it at once, in the middle of 40 check-ins.
  const scan = (personId: string) =>
    operator.post(`/api/attendance/sessions/${id}/check-ins`, { personId, reason: 'lost' });
  const before = ids.slice(1, 21).map(scan);
  const started = performance.now();
  const closing = [close(operator, id), close(operator, id)];
  const after = ids.slice(21, 41).map(scan);
  const closed = await Promise.all(closing);
  const took = Math.round(performance.now() - started);

  expect(closed.map(({ status }) => status).sort()).toEqual([200, 409]);
  const answers = await Promise.all([...before, ...after]);
  const accepted = answers.filter(({ status }) => status === 200).length;
  for (const { status, body } of answers) {
    if (status !== 200) expect(body.code).toBe('attendance.session_not_open');
  }
  const { body } = await operator.get(`/api/attendance/sessions/${id}`);
  expect(body).toMatchObject({
    ...{ late: accepted + 1, missing: 0 },
    closing: { absent: ROSTER - accepted - 1, excused: 0 },
  });
  console.info(`Closing with ${ROSTER} on the Roster took ${took} ms, with ${accepted} let in`);
  expect(took).toBeLessThan(TARGET_MS);
});
