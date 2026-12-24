import { afterAll, beforeAll, expect, test } from 'vitest';
import type { TestClient } from '../support/client.ts';
import {
  check,
  HANA_ROW,
  peopleFile,
  REGULAR_ROW,
  rowsOf,
  type TypedPerson,
  YONAS_ROW,
} from '../support/spreadsheets.ts';
import { startTestSystem, type TestSystem } from '../support/system.ts';
import { signInWith } from '../support/users.ts';

/**
 * Dates are typed in the Ethiopian calendar. Each is given back as it was understood, because a
 * Gregorian one can be a date there too, some seven years later. Today is 11 Tahsas 2019, or
 * 2026-12-20.
 */

let system: TestSystem;
let officer: TestClient;
beforeAll(async () => {
  system = await startTestSystem();
  officer = await signInWith(system, { role: 'records_officer' });
});
afterAll(() => system.stop());

const checked = async (person: TypedPerson) =>
  (await rowsOf(officer, (await check(officer, peopleFile(person))).id))[0];

test('every date is given as it was understood, in the order of the template', async () => {
  const { state, dates } = await checked({
    ...REGULAR_ROW,
    ...{ birthDate: '10/02/1989', yearJoined: '2010', regularSince: '05/2012' },
    ...{ status: 'On Leave', statusSince: '01/01/2019', statusUntil: '01/06/2019' },
  });

  expect(state).toBe('ready');
  expect(dates).toEqual([
    { column: 'birthDate', date: { date: '1996-10-20', precision: 'day' }, asGregorian: null },
    // The middle of 2010, whatever day the register will hold.
    { column: 'yearJoined', date: { date: '2018-03-10', precision: 'year' }, asGregorian: null },
    { column: 'regularSince', date: { date: '2020-01-24', precision: 'month' }, asGregorian: null },
    { column: 'statusSince', date: { date: '2026-09-11', precision: 'day' }, asGregorian: null },
    { column: 'statusUntil', date: { date: '2027-02-08', precision: 'day' }, asGregorian: null },
  ]);
});

test('an estimated age is given as the time of birth', async () => {
  const { dates } = await checked({ ...YONAS_ROW, birthDate: null, estimatedAge: 19 });
  expect(dates).toEqual([
    {
      column: 'estimatedAge',
      date: { date: expect.stringMatching(/^2007-/), precision: 'age' },
      asGregorian: null,
    },
  ]);
});

const day = (date: string) => ({ date, precision: 'day' });

test.each<[what: string, row: TypedPerson, column: string, problem: string, gregorian: object]>([
  [
    'a day that no Ethiopian month has',
    { ...YONAS_ROW, birthDate: '31/05/1990' },
    ...(['birthDate', 'import.no_such_day', day('1990-05-31')] as const),
  ],
  [
    'a day that is still to come',
    { ...HANA_ROW, birthDate: '12/09/2020' },
    ...(['birthDate', 'people.birth_date_in_future', day('2020-09-12')] as const),
  ],
  [
    'a year that is still to come',
    { ...REGULAR_ROW, yearJoined: '2024' },
    ...([
      'yearJoined',
      'membership.joined_in_future',
      { date: '2024-07-01', precision: 'year' },
    ] as const),
  ],
  [
    'a calendar that is named',
    { ...YONAS_ROW, birthDate: '12/09/2007 G.C.' },
    ...(['birthDate', 'import.date_wrong', day('2007-09-12')] as const),
  ],
  [
    'the way that computers write it',
    { ...YONAS_ROW, birthDate: '2007-09-12' },
    ...(['birthDate', 'import.date_wrong', day('2007-09-12')] as const),
  ],
  [
    'an end that is years away',
    {
      ...REGULAR_ROW,
      ...{ status: 'On Leave', statusSince: '01/01/2019', statusUntil: '01/06/2027' },
    },
    ...(['statusUntil', 'membership.ends_too_late', day('2027-06-01')] as const),
  ],
])('%s makes sense only as Gregorian', async (_what, row, column, problem, asGregorian) => {
  const { problems, dates } = await checked(row);

  expect(problems).toEqual([{ column, code: problem }]);
  expect(dates.find((one: { column: string }) => one.column === column)).toMatchObject({
    asGregorian,
  });
});

test.each<[what: string, birthDate: string]>([
  ['wrong in both calendars', '31/02/1990'],
  ['to come in both', '01/01/2030'],
  ['named as Ethiopian', '01/01/2020 E.C.'],
  ['no date', 'long ago'],
])('a date that is %s is not said to be Gregorian', async (_what, birthDate) => {
  const { state, dates } = await checked({ ...HANA_ROW, birthDate });
  expect(state).toBe('error');
  expect(dates.map(({ asGregorian }: { asGregorian: unknown }) => asGregorian)).toEqual(
    birthDate === 'long ago' ? [] : [null],
  );
});

test('an end that is over in the Gregorian calendar is only too late', async () => {
  const { problems, dates } = await checked({
    ...REGULAR_ROW,
    ...{ status: 'On Leave', statusSince: '01/01/2019', statusUntil: '01/01/2025' },
  });

  expect(problems).toEqual([{ column: 'statusUntil', code: 'membership.ends_too_late' }]);
  expect(dates.at(-1)).toMatchObject({ column: 'statusUntil', asGregorian: null });
});
