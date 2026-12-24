import { expect } from 'vitest';
import { register, YONAS } from '../support/people.ts';
import {
  check,
  HANA_ROW,
  peopleFile,
  REGULAR_ROW,
  rowsOf,
  YONAS_ROW,
} from '../support/spreadsheets.ts';
import { test } from '../support/test.ts';
import { signInWith } from '../support/users.ts';

test('a checked file says which rows are ready, and nobody enters the register', async ({
  system,
}) => {
  const officer = await signInWith(system, { role: 'records_officer' });

  const batch = await check(officer, peopleFile(YONAS_ROW, HANA_ROW, REGULAR_ROW));

  expect(batch.counts).toEqual({
    ...{ rows: 3, ready: 3, error: 0, duplicate: 0 },
    ...{ leftOut: 0, committed: 0 },
  });
  const rows = await rowsOf(officer, batch.id);
  expect(rows.map(({ number, name, state }) => [number, name, state])).toEqual([
    [2, 'Yonas Tesfaye Bekele', 'ready'],
    [3, 'Hana Dawit Alemu', 'ready'],
    [4, 'Meron Kebede Assefa', 'ready'],
  ]);
  expect((await officer.get('/api/people')).body.total).toBe(0);
});

test('a row that may be someone in the register is a possible duplicate', async ({ system }) => {
  const officer = await signInWith(system, { role: 'records_officer' });
  const yonas = await register(officer, YONAS);

  const batch = await check(officer, peopleFile({ ...YONAS_ROW, fatherName: 'Tesfaaye' }));

  const [row] = await rowsOf(officer, batch.id);
  expect(row.state).toBe('duplicate');
  expect(row.duplicates).toMatchObject([
    { about: 'person', person: { id: yonas }, row: null, isSame: false },
  ]);
});
