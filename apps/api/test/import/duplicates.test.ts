import { expect } from 'vitest';
import { bornOn, HANA, register, SARA, YONAS } from '../support/people.ts';
import {
  check,
  HANA_ROW,
  peopleFile,
  REGULAR_ROW,
  rowsOf,
  type TypedPerson,
  YONAS_ROW,
} from '../support/spreadsheets.ts';
import { test } from '../support/test.ts';
import type { TestClient } from '../support/client.ts';
import { signInWith } from '../support/users.ts';

/** Who may be somebody else, in the register or in the same file. */

const checked = async (officer: TestClient, ...people: TypedPerson[]) =>
  rowsOf(officer, (await check(officer, peopleFile(...people))).id);

test('someone typed twice is marked in the later row', async ({ system }) => {
  const officer = await signInWith(system, { role: 'records_officer' });

  const rows = await checked(officer, YONAS_ROW, { ...YONAS_ROW, givenName: 'Yonnas' });

  expect(rows.map(({ state }) => state)).toEqual(['ready', 'duplicate']);
  expect(rows[1].duplicates).toEqual([
    {
      id: expect.any(String),
      about: 'person',
      isSame: false,
      answer: null,
      canBeSame: true,
      reasons: ['same_names', 'birth_date', 'phone'],
      person: null,
      row: { number: 2, as: 'person', name: 'Yonas Tesfaye Bekele' },
    },
  ]);
});

test('brothers and sisters share a guardian without a question', async ({ system }) => {
  const officer = await signInWith(system, { role: 'records_officer' });

  const rows = await checked(officer, HANA_ROW, {
    ...HANA_ROW,
    givenName: 'Samuel',
    gender: 'Male',
    guardianPhone: '+251 933 000 001',
  });

  expect(rows.map(({ state }) => state)).toEqual(['ready', 'ready']);
  expect(rows[1].duplicates).toMatchObject([
    { about: 'guardian', isSame: true, person: null, row: { number: 2, as: 'guardian' } },
  ]);
});

test('twins are two people, unless their names sound the same', async ({ system }) => {
  const officer = await signInWith(system, { role: 'records_officer' });

  const rows = await checked(
    officer,
    HANA_ROW,
    { ...HANA_ROW, givenName: 'Helen' },
    { ...HANA_ROW, givenName: 'Hanna' },
  );

  expect(rows.map(({ state }) => state)).toEqual(['ready', 'ready', 'duplicate']);
});

test('a guardian with the same names and another phone is a question', async ({ system }) => {
  const officer = await signInWith(system, { role: 'records_officer' });

  const rows = await checked(officer, HANA_ROW, {
    ...HANA_ROW,
    givenName: 'Samuel',
    guardianPhone: '0955000001',
  });

  expect(rows.map(({ state }) => state)).toEqual(['ready', 'duplicate']);
  expect(rows[1].duplicates).toMatchObject([{ about: 'guardian', isSame: false }]);
});

test('a parent with a row of their own is the guardian, wherever that row is', async ({
  system,
}) => {
  const officer = await signInWith(system, { role: 'records_officer' });
  const parent = {
    ...REGULAR_ROW,
    givenName: 'Sara',
    fatherName: 'Girma',
    grandfatherName: 'Wolde',
    phone: '0933000001',
  };

  const rows = await checked(officer, HANA_ROW, parent);

  expect(rows.map(({ state }) => state)).toEqual(['ready', 'ready']);
  expect(rows[0].duplicates).toMatchObject([
    { about: 'guardian', isSame: true, row: { number: 3, as: 'person' } },
  ]);
});

test('a guardian on record is recognised, and a person who is on record as one is a question', async ({
  system,
}) => {
  const officer = await signInWith(system, { role: 'records_officer' });
  const hana = await register(officer, HANA);
  const family = (await officer.get(`/api/people/${hana}/family`)).body;
  const sara = family.relatives[0].personId;

  const samuel = { ...HANA_ROW, givenName: 'Samuel' };
  const [alone] = await checked(officer, samuel);
  expect(alone).toMatchObject({
    state: 'ready',
    duplicates: [{ about: 'guardian', isSame: true, person: { id: sara } }],
  });

  const rows = await checked(officer, samuel, SARA_ROW);
  expect(rows[1]).toMatchObject({
    state: 'duplicate',
    duplicates: [{ about: 'person', isSame: false, person: { id: sara } }],
  });
  // Until that is answered there are two people who could be the guardian.
  expect(guardianOf(rows[0])).toEqual([
    ['may be', sara],
    ['may be', 3],
  ]);
});

test('a child with the names and phone of a guardian is never taken for them', async ({
  system,
}) => {
  const officer = await signInWith(system, { role: 'records_officer' });
  await register(officer, {
    ...bornOn(YONAS, '2015-01-01'),
    ...SARA_NAMES,
    family: { guardian: { relative: { kind: 'new', ...SARA, givenName: 'Marta' } } },
    contact: { phones: SARA.phones },
  });

  const [row] = await checked(officer, HANA_ROW);

  expect(row).toMatchObject({
    state: 'duplicate',
    duplicates: [{ about: 'guardian', isSame: false }],
  });
});

test('someone who gives themselves as the guardian is a question', async ({ system }) => {
  const officer = await signInWith(system, { role: 'records_officer' });

  const [row] = await checked(officer, {
    ...YONAS_ROW,
    guardianGivenName: 'Yonas',
    guardianFatherName: 'Tesfaye',
    guardianGrandfatherName: 'Bekele',
    guardianPhone: '0911234567',
  });

  expect(row).toMatchObject({
    state: 'duplicate',
    duplicates: [{ about: 'guardian', isSame: false, row: { number: 2, as: 'person' } }],
  });
});

test('the same file twice says the same, for nobody was registered', async ({ system }) => {
  const officer = await signInWith(system, { role: 'records_officer' });

  expect((await check(officer, peopleFile(YONAS_ROW, HANA_ROW))).counts.ready).toBe(2);
  expect((await check(officer, peopleFile(YONAS_ROW, HANA_ROW))).counts.ready).toBe(2);
});

/** An adult whose names and phone are those of the guardian in `HANA_ROW`. */
const SARA_ROW: TypedPerson = {
  ...YONAS_ROW,
  ...{ givenName: 'Sara', fatherName: 'Girma', grandfatherName: 'Wolde' },
  ...{ gender: 'Female', birthDate: '01/01/1975', phone: '0933000001' },
};
/** A guardian for someone under 18. */
const GUARDED: TypedPerson = {
  ...{ guardianGivenName: 'Marta', guardianFatherName: 'Hailu' },
  ...{ guardianGrandfatherName: 'Negash', guardianPhone: '0944000009' },
};
/** What a row says about the guardian: who it is, or may be. */
const guardianOf = ({ duplicates }: { duplicates: Found[] }) =>
  duplicates
    .filter(({ about }) => about === 'guardian')
    .map(({ isSame, person, row }) => [isSame ? 'is' : 'may be', person?.id ?? row!.number]);
interface Found {
  about: string;
  isSame: boolean;
  person: { id: string } | null;
  row: { number: number } | null;
}

test('two people on record whom an officer told apart are both named as the guardian', async ({
  system,
}) => {
  const officer = await signInWith(system, { role: 'records_officer' });
  const guardianIn = async (child: object) => {
    const id = await register(officer, child);
    return (await officer.get(`/api/people/${id}/family`)).body.relatives[0].personId as string;
  };
  const one = await guardianIn(HANA);
  const other = await guardianIn({ ...HANA, givenName: 'Lidya', fatherName: 'Hagos' });
  expect(one).not.toBe(other);

  const [row] = await checked(officer, { ...HANA_ROW, givenName: 'Samuel' });

  expect(row.state).toBe('duplicate');
  expect(guardianOf(row).sort()).toEqual(
    [
      ['may be', one],
      ['may be', other],
    ].sort(),
  );
});

test('two such people in the file are both named as well', async ({ system }) => {
  const officer = await signInWith(system, { role: 'records_officer' });

  const rows = await checked(officer, SARA_ROW, { ...SARA_ROW, birthDate: '01/01/1950' }, HANA_ROW);

  expect(rows.map(({ state }) => state)).toEqual(['ready', 'duplicate', 'duplicate']);
  expect(guardianOf(rows[2])).toEqual([
    ['may be', 2],
    ['may be', 3],
  ]);
});

test.for<[who: string, sara: TypedPerson]>([
  ['someone too young to be the parent', { birthDate: '01/01/1996' }],
  ['a child', { birthDate: '01/01/2008', ...GUARDED }],
  ['someone whose row has errors', { gender: null }],
  ['a child whose birth date is mistyped', { birthDate: '32/01/2008', ...GUARDED }],
])('%s is not taken for the guardian without a question', async ([, sara], { system }) => {
  const officer = await signInWith(system, { role: 'records_officer' });
  const rows = await checked(officer, { ...SARA_ROW, ...sara }, HANA_ROW);
  expect(rows[1].state).toBe('duplicate');
  expect(guardianOf(rows[1])).toEqual([['may be', 2]]);
});

test('someone just old enough to be the parent is taken for the guardian', async ({ system }) => {
  const officer = await signInWith(system, { role: 'records_officer' });
  // Hana was born on 21/01/2009.
  const rows = await checked(officer, { ...SARA_ROW, birthDate: '21/01/1994' }, HANA_ROW);
  expect(rows.map(({ state }) => state)).toEqual(['ready', 'ready']);
  expect(guardianOf(rows[1])).toEqual([['is', 2]]);
});

test('brothers and sisters share a guardian though one of their rows has an error', async ({
  system,
}) => {
  const officer = await signInWith(system, { role: 'records_officer' });

  const rows = await checked(
    officer,
    { ...HANA_ROW, gender: null },
    { ...HANA_ROW, givenName: 'Samuel' },
    { ...HANA_ROW, givenName: 'Lidya' },
  );

  expect(rows.map(({ state }) => state)).toEqual(['error', 'ready', 'ready']);
  expect(rows.map(guardianOf)).toEqual([[['is', 3]], [], [['is', 3]]]);
});

test('two people cannot be the guardian of each other', async ({ system }) => {
  const officer = await signInWith(system, { role: 'records_officer' });
  const marta = {
    ...SARA_ROW,
    ...{ givenName: 'Marta', fatherName: 'Dawit', grandfatherName: 'Alemu' },
    phone: '0944000001',
  };
  const asGuardian = ({ givenName, fatherName, grandfatherName, phone }: TypedPerson) => ({
    guardianGivenName: givenName!,
    guardianFatherName: fatherName!,
    guardianGrandfatherName: grandfatherName!,
    guardianPhone: phone!,
  });

  const rows = await checked(
    officer,
    { ...SARA_ROW, ...asGuardian(marta) },
    YONAS_ROW,
    { ...marta, ...asGuardian(SARA_ROW) },
    HANA_ROW,
  );

  const problems = [{ column: 'guardianGivenName', code: 'import.guardians_of_each_other' }];
  expect(rows.map(({ state, problems }) => [state, problems])).toEqual([
    ['error', problems],
    ['ready', []],
    ['error', problems],
    // Whoever has a row with an error is asked about.
    ['duplicate', []],
  ]);
});

const SARA_NAMES = { givenName: 'Sara', fatherName: 'Girma', grandfatherName: 'Wolde' };

test('a row that was copied down the whole sheet lists only the first who are alike', async ({
  system,
}) => {
  const officer = await signInWith(system, { role: 'records_officer' });
  const batch = await check(officer, peopleFile(...Array<TypedPerson>(100).fill(HANA_ROW)));

  expect(batch.counts).toEqual({
    rows: 100,
    error: 0,
    duplicate: 99,
    ready: 1,
    leftOut: 0,
    committed: 0,
  });
  const { body } = await officer.get(`/api/import/batches/${batch.id}/rows?state=duplicate`);
  const [second] = body.items;
  expect(second).toMatchObject({ number: 3, notices: [] });
  const last = body.items.at(-1);
  expect(last.notices).toEqual(['more_duplicates']);
  // Twenty who may be the same person. The guardian is the one of the first row, without a question.
  expect(last.duplicates).toHaveLength(21);
  const numbers = last.duplicates.map(({ row }: { row: { number: number } }) => row.number);
  expect(numbers).toEqual(numbers.toSorted((a: number, b: number) => a - b));
});
