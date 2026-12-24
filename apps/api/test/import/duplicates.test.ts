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

  const rows = await checked(
    officer,
    { ...HANA_ROW, givenName: 'Samuel' },
    { ...YONAS_ROW, ...SARA_NAMES, phone: '0933000001', gender: 'Female' },
  );

  expect(rows[0]).toMatchObject({
    state: 'ready',
    duplicates: [{ about: 'guardian', isSame: true, person: { id: sara } }],
  });
  expect(rows[1]).toMatchObject({
    state: 'duplicate',
    duplicates: [{ about: 'person', isSame: false, person: { id: sara } }],
  });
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

const SARA_NAMES = { givenName: 'Sara', fatherName: 'Girma', grandfatherName: 'Wolde' };
