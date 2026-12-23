import { afterEach, beforeEach, expect, test } from 'vitest';
import { whileChangesWait } from '../support/audit.ts';
import type { TestClient } from '../support/client.ts';
import { ExampleDuplicatesModule, manyRows } from '../support/example-duplicates.ts';
import { answered, bornOn, HANA, register, YONAS } from '../support/people.ts';
import { queryAsOwner } from '../support/postgres.ts';
import { startTestSystem, type TestSystem } from '../support/system.ts';
import { CHILDREN, signInWith } from '../support/users.ts';

/** What the people module offers to an import and to the list of duplicates. */

let system: TestSystem;
let officer: TestClient;
beforeEach(async () => {
  system = await startTestSystem({ modules: [ExampleDuplicatesModule] });
  officer = await signInWith(system, { role: 'records_officer' });
});
afterEach(() => system.stop());

test('a pair that is not a duplicate is remembered, and one left open is not', async () => {
  const pairs = async () =>
    (await officer.get('/api/example-duplicates/pairs')).body.items.map(
      ({ ids }: { ids: string[] }) => ids,
    );
  const first = await register(officer, YONAS);
  // `register` says that they are not the same.
  const second = await register(officer, YONAS);
  expect(await pairs()).toEqual([]);

  const hana = await register(officer, { ...bornOn(HANA, '2012-01-01'), givenName: 'Liya' });
  const limited = await signInWith(system, { role: 'records_officer', sectionId: CHILDREN });
  const young = { ...HANA, givenName: 'Liya' };
  const { status, body } = await limited.post('/api/people', await answered(limited, young));
  expect(status).toBe(201);
  // Both the children and their guardians are for someone else to compare.
  const open = await pairs();
  expect(open).toContainEqual([hana, body.id].sort());
  expect(open.flat()).not.toContain(first);
  expect(open.flat()).not.toContain(second);
});

test('people registered in one transaction are compared with each other', async () => {
  const abel = { ...YONAS, givenName: 'Abel' };
  const commit = (people: object[]) => officer.post('/api/example-duplicates/commit', { people });
  const total = async () => (await officer.get('/api/people')).body.total;

  expect((await commit([YONAS, abel, { ...YONAS, fatherName: 'Tesfay' }])).status).toBe(409);
  expect(await total()).toBe(0);
  expect((await commit([YONAS, abel])).status).toBe(200);
  expect(await total()).toBe(2);
  expect((await commit([abel])).status).toBe(409);
});

test('someone registered while such a transaction runs is compared with its people', async () => {
  const commit = () => officer.post('/api/example-duplicates/commit', { people: [YONAS] });

  const answers = await whileChangesWait(system, 2, () => [
    commit(),
    officer.post('/api/people', YONAS),
  ]);

  expect(answers.filter(({ status }) => status === 409)).toHaveLength(1);
  expect((await officer.get('/api/people')).body.total).toBe(1);
});

test('the comparison follows a correction', async () => {
  const pairs = async () => (await officer.get('/api/example-duplicates/pairs')).body.items.length;
  const yonas = await register(officer, YONAS);
  await register(officer, { ...YONAS, givenName: 'Abel' });
  expect(await pairs()).toBe(0);

  // Details can be edited through the API once #13 is there, whose tests should then replace this.
  await queryAsOwner(
    system.database,
    `UPDATE people.person SET given_name = 'Abiel' WHERE id = '${yonas}'`,
  );

  expect(await pairs()).toBe(1);
  expect((await officer.post('/api/people', { ...YONAS, givenName: 'Abel' })).status).toBe(409);
  expect((await officer.post('/api/people', YONAS)).status).toBe(201);
});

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

  // To see them: --reporter=verbose.
  console.log(`Rows: ${rows.time} ms, pairs: ${pairs.time} ms, one registration: ${one.time} ms`);
  expect([rows.status, pairs.status, one.status]).toEqual([200, 200, 201]);
  // Every row is on record.
  expect(rows.body.items).toHaveLength(count);
  expect(rows.time).toBeLessThan(10_000);
  expect(pairs.time).toBeLessThan(10_000);
  expect(one.time).toBeLessThan(1_000);
});
