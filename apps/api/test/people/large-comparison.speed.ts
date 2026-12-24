import { afterAll, beforeAll, expect, test } from 'vitest';
import type { TestClient } from '../support/client.ts';
import { ExampleDuplicatesModule, manyRows } from '../support/example-duplicates.ts';
import { YONAS } from '../support/people.ts';
import { queryAsOwner } from '../support/postgres.ts';
import { startTestSystem, type TestSystem } from '../support/system.ts';
import { signInWith } from '../support/users.ts';

let system: TestSystem;
let officer: TestClient;
beforeAll(async () => {
  system = await startTestSystem({ modules: [ExampleDuplicatesModule] });
  officer = await signInWith(system, { role: 'records_officer' });
});
afterAll(() => system.stop());

test('5,000 rows are compared with 5,000 people and with each other in seconds', async () => {
  const count = 5000;
  await queryAsOwner(
    system.database,
    `INSERT INTO people.person (id, given_name, father_name, grandfather_name, learner_from, gender,
       birth_date, birth_date_precision, phones, skill_ids, registered_at)
     SELECT gen_random_uuid(), "givenName", "fatherName", "grandfatherName", '2026-12-01', 'male',
       date '1970-03-10' + (hashtext(phones[1]) & 16383), 'year', phones, '{}', '2026-12-01'
     FROM json_to_recordset('${JSON.stringify(manyRows(count))}')
       AS row ("givenName" text, "fatherName" text, "grandfatherName" text, phones text[])`,
  );
  const timed = async (request: () => ReturnType<TestClient['get']>) => {
    const started = performance.now();
    const { status, body } = await request();
    return { status, body, time: Math.round(performance.now() - started) };
  };

  const rows = await timed(() => officer.post('/api/example-duplicates/check-many', { count }));
  const pairs = await timed(() => officer.get('/api/example-duplicates/pairs'));
  const one = await timed(() => officer.post('/api/people', { ...YONAS, givenName: 'Netsanet' }));

  console.info(`Rows: ${rows.time} ms, pairs: ${pairs.time} ms, one registration: ${one.time} ms`);
  expect([rows.status, pairs.status, one.status]).toEqual([200, 200, 201]);
  // Every row is on record.
  expect(rows.body.items).toHaveLength(count);
  expect(rows.time).toBeLessThan(10_000);
  expect(pairs.time).toBeLessThan(10_000);
  expect(one.time).toBeLessThan(1_000);
});
