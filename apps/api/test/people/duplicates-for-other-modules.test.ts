import { afterEach, beforeEach, expect, test } from 'vitest';
import { whileChangesWait } from '../support/audit.ts';
import type { TestClient } from '../support/client.ts';
import { edit } from '../support/editing.ts';
import { ExampleDuplicatesModule } from '../support/example-duplicates.ts';
import { answered, bornOn, HANA, register, YONAS } from '../support/people.ts';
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

  const corrected = await edit(officer, yonas, { givenName: 'Abiel' }, 'It was misspelled');
  expect(corrected.status).toBe(204);

  expect(await pairs()).toBe(1);
  expect((await officer.post('/api/people', { ...YONAS, givenName: 'Abel' })).status).toBe(409);
  expect((await officer.post('/api/people', YONAS)).status).toBe(201);
});
