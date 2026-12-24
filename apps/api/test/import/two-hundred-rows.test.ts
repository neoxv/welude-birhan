import { expect } from 'vitest';
import { auditEntries } from '../support/audit.ts';
import { register, YONAS } from '../support/people.ts';
import {
  check,
  HANA_ROW,
  peopleFile,
  rowsOf,
  type TypedPerson,
  YONAS_ROW,
} from '../support/spreadsheets.ts';
import { test } from '../support/test.ts';
import { signInWith } from '../support/users.ts';

/** Names that do not sound alike, for people who are all somebody else. */
const GIVEN = [
  'Abel',
  'Bethel',
  'Dagim',
  'Eleni',
  'Fikir',
  'Genet',
  'Kidus',
  'Lidya',
  'Nahom',
  'Ruth',
];
const FATHER = [
  'Alemu',
  'Bekele',
  'Desta',
  'Girma',
  'Haile',
  'Kebede',
  'Lemma',
  'Mulugeta',
  'Negash',
  'Worku',
];

/** The person in the row with this number, from 2 to 201. Every tenth is a child. */
function person(number: number): TypedPerson {
  const index = number - 2;
  const isChild = index % 10 === 0;
  return {
    givenName: GIVEN[index % 10]!,
    fatherName: FATHER[Math.floor(index / 10) % 10]!,
    grandfatherName: index < 100 ? 'Tadesse' : 'Yohannes',
    gender: index % 2 ? 'Female' : 'Male',
    birthDate: `${index < 100 ? '05' : '06'}/03/${isChild ? 2009 : 1980 + (index % 20)}`,
    phone: `0911${String(100_000 + index)}`,
    ...(isChild && {
      guardianGivenName: 'Tigist',
      guardianFatherName: FATHER[Math.floor(index / 10) % 10]!,
      guardianGrandfatherName: index < 100 ? 'Mengistu' : 'Zewde',
      guardianPhone: `0922${String(100_000 + index)}`,
    }),
  };
}

test('200 rows with 5 errors and 3 possible duplicates report exactly those', async ({
  system,
}) => {
  const officer = await signInWith(system, { role: 'records_officer' });
  await register(officer, YONAS);
  const registered = async () => (await officer.get('/api/people')).body;
  const before = await registered();
  const people = Array.from({ length: 200 }, (_, index) => person(index + 2));
  const at = (number: number) => people[number - 2]!;
  // Five rows with an error each, of different kinds.
  at(12).guardianGivenName = null;
  at(12).guardianFatherName = null;
  at(12).guardianGrandfatherName = null;
  at(12).guardianPhone = null;
  at(33).phone = '0911 23';
  at(57).birthDate = '31/05/1990';
  at(104).gender = null;
  at(180).givenName = '12';
  // Three who may be someone else: one in the register, and two in earlier rows.
  Object.assign(at(45), YONAS_ROW);
  Object.assign(at(99), at(21));
  Object.assign(at(150), HANA_ROW);
  Object.assign(at(199), { ...HANA_ROW, givenName: 'Hanna' });

  const batch = await check(officer, peopleFile(...people));

  expect(batch.counts).toEqual({
    rows: 200,
    error: 5,
    duplicate: 3,
    ready: 192,
    leftOut: 0,
    committed: 0,
  });
  const errors = await rowsOf(officer, batch.id, 'error');
  expect(errors.map(({ number, problems }) => [number, problems])).toEqual([
    [12, [{ column: 'guardianGivenName', code: 'family.guardian_required' }]],
    [33, [{ column: 'phone', code: 'import.phone_wrong' }]],
    [57, [{ column: 'birthDate', code: 'import.no_such_day' }]],
    [104, [{ column: 'gender', code: 'import.missing' }]],
    [180, [{ column: 'givenName', code: 'import.name_wrong' }]],
  ]);
  const duplicates = await rowsOf(officer, batch.id, 'duplicate');
  expect(
    duplicates.map(({ number, duplicates: [found] }) => [
      number,
      found.person?.givenName ?? found.row.number,
    ]),
  ).toEqual([
    [45, 'Yonas'],
    [99, 21],
    [199, 150],
  ]);
  expect(await rowsOf(officer, batch.id, 'ready')).toHaveLength(192);
  expect(await rowsOf(officer, batch.id)).toHaveLength(200);

  // The register is as it was, and nothing in the log says otherwise.
  expect(await registered()).toEqual(before);
  expect(await auditEntries(system, 'people.learner_registered')).toHaveLength(1);
  expect(await auditEntries(system, 'membership.form_filed')).toHaveLength(0);
});
