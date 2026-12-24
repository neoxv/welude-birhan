import { expect } from 'vitest';
import type { TestClient } from '../support/client.ts';
import { PERMANENT_FORM, registerMember } from '../support/membership.ts';
import { join } from '../support/merging.ts';
import { bornOn, YONAS } from '../support/people.ts';
import {
  check,
  peopleFile,
  REGULAR_ROW,
  rowsOf,
  type TypedPerson,
} from '../support/spreadsheets.ts';
import { test } from '../support/test.ts';
import { signInWith } from '../support/users.ts';

/** The same old paper ID on two people means that one of them is typed wrong, or that they are one. */

const checked = async (officer: TestClient, ...people: TypedPerson[]) =>
  rowsOf(officer, (await check(officer, peopleFile(...people))).id);

/** Someone unlike `REGULAR_ROW` in everything. */
const YARED_ROW: TypedPerson = {
  ...REGULAR_ROW,
  ...{ givenName: 'Yared', fatherName: 'Tadesse', grandfatherName: 'Negash' },
  ...{ gender: 'Male', birthDate: '01/01/1985', phone: '0911999999' },
};

test('the same ID in two rows is a possible duplicate, however it is written', async ({
  system,
}) => {
  const officer = await signInWith(system, { role: 'records_officer' });

  const rows = await checked(
    officer,
    { ...REGULAR_ROW, oldPaperId: 'P-12/3' },
    { ...YARED_ROW, oldPaperId: 'p 12 3' },
    { ...YARED_ROW, givenName: 'Biruk', phone: '0911999998', oldPaperId: 'P-124' },
  );

  expect(rows.map(({ state }) => state)).toEqual(['ready', 'duplicate', 'ready']);
  expect(rows[1].duplicates).toEqual([
    {
      id: expect.any(String),
      about: 'person',
      isSame: false,
      answer: null,
      canBeSame: true,
      reasons: ['old_paper_id'],
      person: null,
      row: { number: 2, as: 'person', name: 'Meron Kebede Assefa' },
    },
  ]);
});

test('someone typed twice with the same ID is named once, with every reason', async ({
  system,
}) => {
  const officer = await signInWith(system, { role: 'records_officer' });
  const meron = { ...REGULAR_ROW, oldPaperId: 'P-12' };

  const [, again] = await checked(officer, meron, meron);

  expect(again.duplicates).toMatchObject([
    { reasons: ['same_names', 'birth_date', 'phone', 'old_paper_id'], row: { number: 2 } },
  ]);
});

test('an ID that someone on record has, and a Member Number typed as one, are questions', async ({
  system,
}) => {
  const officer = await signInWith(system, { role: 'records_officer' });
  const { id, memberNumber } = await registerMember(officer, bornOn(YONAS, '1990-01-01'), {
    ...PERMANENT_FORM,
    oldPaperId: 'P-9',
  });

  const rows = await checked(
    officer,
    { ...REGULAR_ROW, oldPaperId: 'P 9' },
    { ...YARED_ROW, oldPaperId: memberNumber.toLowerCase() },
  );

  expect(rows.map(({ state }) => state)).toEqual(['duplicate', 'duplicate']);
  expect(rows[0].duplicates).toMatchObject([{ reasons: ['old_paper_id'], person: { id } }]);
  expect(rows[1].duplicates).toMatchObject([{ reasons: ['member_number'], person: { id } }]);
});

test('someone whose two records were joined is named once for either number and paper ID', async ({
  system,
}) => {
  const officer = await signInWith(system, { role: 'records_officer' });
  const adult = bornOn(YONAS, '1990-01-01');
  const { id } = await registerMember(officer, adult, PERMANENT_FORM);
  const other = await registerMember(officer, adult, { ...PERMANENT_FORM, oldPaperId: 'P-9' });
  await join(officer, { kept: id, merged: other.id });

  const rows = await checked(
    officer,
    { ...REGULAR_ROW, oldPaperId: 'P 9' },
    { ...YARED_ROW, oldPaperId: other.memberNumber },
  );

  expect(rows[0].duplicates).toMatchObject([{ reasons: ['old_paper_id'], person: { id } }]);
  expect(rows[1].duplicates).toMatchObject([{ reasons: ['member_number'], person: { id } }]);
});

test('what only looks like a Member Number is marked', async ({ system }) => {
  const officer = await signInWith(system, { role: 'records_officer' });

  const rows = await checked(
    officer,
    { ...REGULAR_ROW, oldPaperId: 'C19-0001' },
    { ...YARED_ROW, oldPaperId: 'UBB/0001' },
  );

  expect(rows.map(({ state, notices }) => [state, notices])).toEqual([
    ['ready', ['like_member_number']],
    ['ready', []],
  ]);
});

test('one ID in a whole column lists only some of the people', async ({ system }) => {
  const officer = await signInWith(system, { role: 'records_officer' });
  const names = ['Ba', 'De', 'Fi', 'Go', 'Ku', 'La'].flatMap((first) =>
    ['bel', 'dem', 'gor', 'kis', 'mut'].map((second) => first + second),
  );

  const rows = await checked(
    officer,
    ...names.map((givenName, index) => ({
      ...YARED_ROW,
      ...{ givenName, fatherName: names.at(-1 - index)!, oldPaperId: 'none' },
      phone: `09119000${10 + index}`,
    })),
  );

  expect(rows.at(-1).notices).toEqual(['more_duplicates']);
  expect(rows.at(-1).duplicates).toHaveLength(20);
});
