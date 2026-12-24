import { afterAll, beforeAll, expect, test } from 'vitest';
import type { TestClient } from '../support/client.ts';
import { edit, editSpiritual, historyOf, item, spiritualHistoryOf } from '../support/editing.ts';
import { comparisonOf, join, merge } from '../support/merging.ts';
import { register, YONAS } from '../support/people.ts';
import { check, peopleFile, rowsOf, YONAS_ROW } from '../support/spreadsheets.ts';
import { startTestSystem, type TestSystem } from '../support/system.ts';
import { signInWith } from '../support/users.ts';

/** The details of two records that are joined. */

let system: TestSystem;
let officer: TestClient;
beforeAll(async () => {
  system = await startTestSystem();
  officer = await signInWith(system, { role: 'records_officer' });
});
afterAll(() => system.stop());

/** Yonas, and the same person written down in another way. */
async function twice(one: object = {}, other: object = {}) {
  return {
    kept: await register(officer, { ...YONAS, ...one }),
    merged: await register(officer, { ...YONAS, fatherName: 'Tesfay', ...other }),
  };
}
const profile = async (id: string) => (await officer.get(`/api/people/${id}`)).body;

test('the officer chooses which value to keep for each field that differs', async () => {
  const pair = await twice(
    { contact: { phones: ['0911 00 00 01'], address: { subCity: 'Bole', woreda: '3' } } },
    {
      personal: { ...YONAS.personal, baptismalName: 'Gebre Maryam' },
      contact: { phones: ['0911 00 00 02'], address: { subCity: 'Arada', landmark: 'Piazza' } },
    },
  );

  await join(officer, pair, {
    choices: { fatherName: pair.merged, phones: 'both', address: pair.merged },
  });

  const { fatherName, personal, contact } = await profile(pair.kept);
  expect(fatherName).toBe('Tesfay');
  // Only one of the two records had it.
  expect(personal.baptismalName).toBe('Gebre Maryam');
  expect(contact.phones).toEqual(['+251911000001', '+251911000002']);
  // An address is kept as a whole: the woreda belonged to the other one.
  expect(contact.address).toMatchObject({ subCity: 'Arada', woreda: null, landmark: 'Piazza' });
});

test('the old link leads to the person who is kept, and nobody is found twice', async () => {
  const before = (await officer.post('/api/people/search', {})).body.total;
  const pair = await twice();

  await join(officer, pair);

  expect((await profile(pair.merged)).id).toBe(pair.kept);
  expect((await officer.post('/api/people/search', {})).body.total).toBe(before + 1);
  const late = await officer.patch(`/api/people/${pair.merged}/details`, {
    version: 1,
    changes: { placeOfBirth: 'Adama' },
  });
  expect([late.status, late.body.code]).toEqual([409, 'people.merged']);
});

test('a chain of merges leads to the last one', async () => {
  const { kept, merged } = await twice();
  const third = await register(officer, YONAS);
  await join(officer, { kept, merged });
  await join(officer, { kept: third, merged: kept });
  expect((await profile(merged)).id).toBe(third);
});

test('every field that differs needs a choice', async () => {
  const pair = await twice();
  const { sides, state } = await comparisonOf(officer, pair.kept, pair.merged);
  expect(sides.map(({ details }) => details!.fatherName).sort()).toEqual(['Tesfay', 'Tesfaye']);

  const send = (choices: object) =>
    officer.post('/api/merges', {
      ...{ keptId: pair.kept, mergedId: pair.merged, state, choices, reason: 'Same person' },
    });
  const without = await send({});
  expect([without.status, without.body.code]).toEqual([400, 'merging.choice_needed']);
  expect(without.body.fields[0].path).toBe('choices.fatherName');
  expect((await send({ fatherName: 'both' })).status).toBe(400);
  expect((await send({ fatherName: crypto.randomUUID() })).status).toBe(400);
  expect((await profile(pair.merged)).id).toBe(pair.merged);
});

test('no more phones are kept than a person can have', async () => {
  const phones = (from: number) => [0, 1, 2].map((n) => `091100010${from + n}`);
  const pair = await twice({ contact: { phones: phones(1) } }, { contact: { phones: phones(4) } });
  const { status, body } = await merge(officer, pair, { choices: { phones: 'both' } });
  expect([status, body.code]).toEqual([400, 'merging.too_many_phones']);
});

test('a comparison that is out of date is refused', async () => {
  const pair = await twice();
  const { state } = await comparisonOf(officer, pair.kept, pair.merged);
  expect((await edit(officer, pair.merged, { placeOfBirth: 'Adama' })).status).toBe(204);
  const { status, body } = await merge(officer, pair, { state });
  expect([status, body.code]).toEqual([409, 'merging.changed_meanwhile']);
});

test('the history keeps what both records said before', async () => {
  const pair = await twice();
  await edit(officer, pair.merged, { fatherName: 'Tesfai' }, 'As in the letter');

  await join(officer, pair, { reason: 'The same family book' });

  const history = await historyOf(officer, pair.kept);
  expect(history).toMatchObject([
    {
      isOfOther: true,
      reason: 'The same family book',
      names: [{ field: 'fatherName', old: 'Tesfai', new: 'Tesfaye' }],
    },
    {
      isOfOther: true,
      reason: 'As in the letter',
      names: [{ field: 'fatherName', old: 'Tesfay', new: 'Tesfai' }],
    },
  ]);
});

test('spiritual details are joined without showing them to the officer', async () => {
  const hr = await signInWith(system, { role: 'hr_officer' });
  const pair = await twice();
  const regularly = await item(hr, 'repentance_statuses', 'Regular');
  await editSpiritual(hr, pair.kept, { confessorFather: 'Abba Gebre' }, null);
  await editSpiritual(
    hr,
    pair.merged,
    { confessorFather: 'Abba Tekle', repentanceStatusId: regularly },
    null,
  );
  const comparison = JSON.stringify(await comparisonOf(officer, pair.kept, pair.merged));
  expect(comparison).not.toMatch(/Abba|repentance|spiritual/i);

  await join(officer, pair);

  const { details } = (await hr.get(`/api/people/${pair.kept}/spiritual-details`)).body;
  expect(details).toEqual({ confessorFather: 'Abba Gebre', repentanceStatusId: regularly });
  const history = await spiritualHistoryOf(hr, pair.kept);
  expect(history.map(({ isOfOther }: { isOfOther: boolean }) => isOfOther)).toEqual([
    ...[true, false, true, false],
  ]);
  expect(history[0].changes).toEqual([
    { field: 'confessorFather', old: 'Abba Tekle', new: 'Abba Gebre' },
  ]);
});

test('an import that found both records shows the person who is kept, once', async () => {
  const lone = { ...YONAS, givenName: 'Betre' };
  const pair = { kept: await register(officer, lone), merged: await register(officer, lone) };
  const { id } = await check(officer, peopleFile({ ...YONAS_ROW, givenName: 'Betre' }));
  const people = async () =>
    (await rowsOf(officer, id))[0].duplicates.map(
      ({ person }: { person: { id: string } }) => person.id,
    );
  expect(await people()).toHaveLength(2);
  await join(officer, pair);
  expect(await people()).toEqual([pair.kept]);
});
