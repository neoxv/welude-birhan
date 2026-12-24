import { expect } from 'vitest';
import { auditEntries } from '../support/audit.ts';
import type { TestClient } from '../support/client.ts';
import { join } from '../support/merging.ts';
import { bornOn, HANA, register, YONAS } from '../support/people.ts';
import {
  check,
  commit,
  decide,
  HANA_ROW,
  importPeople,
  peopleFile,
  rowsOf,
  YONAS_ROW,
} from '../support/spreadsheets.ts';
import type { TestSystem } from '../support/system.ts';
import { test } from '../support/test.ts';
import { signInWith } from '../support/users.ts';

/** Files that name people whose two records were joined into one. */

const signIn = (system: TestSystem) => signInWith(system, { role: 'records_officer' });
const originsOf = async (browser: TestClient, id: string) =>
  (await browser.get(`/api/import/origins/${id}`)).body.items.map(
    ({ row, as }: { row: number; as: string }) => [row, as],
  );
const firstRow = async (officer: TestClient, batchId: string) =>
  (await rowsOf(officer, batchId))[0];
/** Two records of Yonas, whom the row resembles, and what the check says about the row. */
async function twoRecords(system: TestSystem) {
  const officer = await signIn(system);
  const kept = await register(officer, YONAS);
  const merged = await register(officer, YONAS);
  const { id } = await check(officer, peopleFile(YONAS_ROW));
  expect((await firstRow(officer, id)).duplicates).toHaveLength(2);
  return { officer, kept, merged, id };
}

test('an imported person who is joined with another record still leads back to the row', async ({
  system,
}) => {
  const officer = await signIn(system);
  const { batchId, ids } = await importPeople(officer, YONAS_ROW, {
    ...HANA_ROW,
    ...{ guardianGivenName: 'Dawit', guardianFatherName: 'Hailu', guardianPhone: '0933777777' },
  });
  const family = (await officer.get(`/api/people/${ids[1]}/family`)).body;
  const guardian = family.relatives[0].personId as string;
  const kept = await register(officer, YONAS);
  const keptGuardian = await register(officer, {
    ...bornOn(YONAS, '1980-01-01'),
    ...{ givenName: 'Dawit', fatherName: 'Hailu', grandfatherName: 'Wolde' },
  });

  await join(officer, { kept, merged: ids[0]! });
  await join(officer, { kept: keptGuardian, merged: guardian });

  const auditor = await signInWith(system, { role: 'auditor' });
  for (const browser of [officer, auditor]) {
    expect(await originsOf(browser, kept)).toEqual([[2, 'person']]);
    expect(await originsOf(browser, keptGuardian)).toEqual([[3, 'guardian']]);
    // The log goes on naming the record of that time.
    expect(await originsOf(browser, ids[0]!)).toEqual([[2, 'person']]);
  }
  expect((await rowsOf(officer, batchId)).map(({ committed }) => committed?.personId)).toEqual([
    kept,
    ids[1],
  ]);
  expect(await commit(officer, batchId, [2, 3])).toMatchObject({ commit: null, before: 2 });
});

test('an answer about a record holds for the one that it was joined with', async ({ system }) => {
  const { officer, kept, merged, id } = await twoRecords(system);
  const isMerged = ({ person }: { person: { id: string } | null }) => person?.id === merged;
  await decide(officer, id, 2, (question) => (isMerged(question) ? 'same' : 'other'));
  await decide(officer, id, 2, 'other');
  await join(officer, { kept, merged });

  const row = await firstRow(officer, id);
  expect(row.duplicates).toMatchObject([{ person: { id: kept }, answer: 'other' }]);
  expect(row.state).toBe('ready');
  expect((await commit(officer, id)).commit).toMatchObject({ registered: 1, onRecord: 0 });
});

test('answers that no longer go together after a merge are asked for again', async ({ system }) => {
  const { officer, kept, merged, id } = await twoRecords(system);
  await decide(officer, id, 2, ({ person }) => (person?.id === merged ? 'same' : 'other'));
  await join(officer, { kept, merged });

  expect((await firstRow(officer, id)).duplicates).toMatchObject([
    { person: { id: kept }, answer: null },
  ]);
  expect((await commit(officer, id)).waiting).toEqual([{ number: 2, state: 'error' }]);
  expect((await firstRow(officer, id)).problems).toEqual([
    { column: null, code: 'import.answers_disagree' },
  ]);

  // There is one question on the page, and one answer is enough.
  expect((await decide(officer, id, 2, 'same')).status).toBe(204);
  expect((await commit(officer, id)).commit).toMatchObject({ registered: 0, onRecord: 1 });
  expect((await firstRow(officer, id)).committed.personId).toBe(kept);
});

test('a page from before the merge cannot give two answers about one person', async ({
  system,
}) => {
  const { officer, kept, merged, id } = await twoRecords(system);
  const { duplicates } = await firstRow(officer, id);
  await join(officer, { kept, merged });

  const { status, body } = await officer.put(`/api/import/batches/${id}/rows/2/decision`, {
    leaveOut: false,
    answers: duplicates.map((question: { id: string }, index: number) => ({
      ...{ id: question.id, answer: index ? 'same' : 'other' },
    })),
  });

  expect([status, body.code]).toEqual([409, 'import.answers_disagree']);
});

test('the comparison shows the record that was kept', async ({ system }) => {
  const { officer, kept, merged, id } = await twoRecords(system);
  await join(officer, { kept, merged });

  const { body } = await officer.get(`/api/import/batches/${id}/rows/2/comparison`);

  expect(body.row.duplicates).toHaveLength(1);
  const shown = body.others.find((one: { id: string }) => one.id === body.row.duplicates[0].id);
  expect(shown).toMatchObject({ givenName: 'Yonas' });
  const viewed = await auditEntries(system, 'import.person_compared');
  expect(viewed.map(({ person_id }) => person_id)).toEqual([kept]);
});

test('a guardian on record who was joined with another record is still the guardian', async ({
  system,
}) => {
  const officer = await signIn(system);
  const child = await register(officer, HANA);
  const [{ personId: sara }] = (await officer.get(`/api/people/${child}/family`)).body.relatives;
  const { id } = await check(
    officer,
    peopleFile({ ...HANA_ROW, givenName: 'Daniel', birthDate: '21/01/2011' }),
  );
  const row = await firstRow(officer, id);
  expect(row.duplicates).toMatchObject([{ about: 'guardian', isSame: true, person: { id: sara } }]);
  const kept = await register(officer, {
    ...bornOn(YONAS, '1980-01-01'),
    ...{ givenName: 'Sara', fatherName: 'Girma', grandfatherName: 'Wolde' },
  });
  await join(officer, { kept, merged: sara });

  expect((await commit(officer, id)).commit).toMatchObject({ registered: 1, guardians: 0 });

  const { committed } = await firstRow(officer, id);
  const { relatives } = (await officer.get(`/api/people/${committed.personId}/family`)).body;
  expect(relatives).toMatchObject([{ personId: kept, isPrimaryGuardian: true }]);
});
