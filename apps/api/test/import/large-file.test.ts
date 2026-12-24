import { expect } from 'vitest';
import { register, YONAS } from '../support/people.ts';
import {
  check,
  HANA_ROW,
  peopleFile,
  REGULAR_ROW,
  type TypedPerson,
} from '../support/spreadsheets.ts';
import { test } from '../support/test.ts';
import { signInWith } from '../support/users.ts';

/** The largest file that is taken, while others go on with their work. */

const ROWS = 5_000;
/** What someone waits for at most. A computer of 2024 takes a few seconds, and GitHub's five times that. */
const WITHIN_SECONDS = 45;
/** How long another request may wait meanwhile. */
const OTHERS_WITHIN_MS = 1_000;

const SOUNDS = ['Ba', 'De', 'Fi', 'Go', 'Ku', 'La', 'Me', 'Ni', 'Ro', 'Su'];
/** A different name for each number. */
const nameOf = (number: number) =>
  [...String(number).padStart(4, '0')]
    .map((digit, index) => (index ? SOUNDS[Number(digit)]!.toLowerCase() : SOUNDS[Number(digit)]!))
    .join('');

test(
  `checks ${ROWS} rows while others register people`,
  { timeout: 2 * WITHIN_SECONDS * 1_000 },
  async ({ system }) => {
    const officer = await signInWith(system, { role: 'records_officer' });
    const other = await signInWith(system, { role: 'records_officer' });
    const file = peopleFile(
      ...Array.from({ length: ROWS }, (_, index) => ({
        ...(index % 2 ? HANA_ROW : REGULAR_ROW),
        givenName: nameOf(index),
        fatherName: nameOf((index * 7 + 13) % 10_000),
        phone: `0911${String(100_000 + index)}`,
        ...(index % 2 && {
          guardianGivenName: nameOf((index * 3 + 5) % 10_000),
          guardianPhone: `0922${String(100_000 + index)}`,
        }),
      })),
    );

    const begun = performance.now();
    let took: number | undefined;
    const checking = check(officer, file).finally(() => (took = performance.now() - begun));
    const waits = { views: [] as number[], registrations: [] as number[] };
    for (let number = 0; took === undefined; number++) {
      const viewed = performance.now();
      expect((await other.get('/api/session')).status).toBe(200);
      const registered = performance.now();
      await register(other, {
        ...YONAS,
        givenName: nameOf(9_999 - number),
        fatherName: nameOf(9_000 - number),
        contact: { phones: [`0944${String(100_000 + number)}`] },
      });
      waits.views.push(registered - viewed);
      waits.registrations.push(performance.now() - registered);
    }
    const { counts } = await checking;

    const longest = {
      view: Math.round(Math.max(...waits.views)),
      registration: Math.round(Math.max(...waits.registrations)),
    };
    console.info(
      `${ROWS} rows (${file.length} bytes) took ${Math.round(took)} ms. Meanwhile ` +
        `${waits.registrations.length} people were registered. The longest waits were ` +
        `${longest.view} ms for a view and ${longest.registration} ms for a registration.`,
      counts,
    );
    expect(counts.rows).toBe(ROWS);
    expect(counts.error).toBe(0);
    expect(took).toBeLessThan(WITHIN_SECONDS * 1_000);
    expect(waits.registrations.length).toBeGreaterThan(5);
    expect(longest.view).toBeLessThan(OTHERS_WITHIN_MS);
    expect(longest.registration).toBeLessThan(2 * OTHERS_WITHIN_MS);
  },
);

/** A phone and a birth date that a spreadsheet counts up when a row is dragged down. */
const draggedDown = (row: number): TypedPerson => ({
  ...HANA_ROW,
  phone: `0911${String(100_000 + row)}`,
  guardianPhone: `0922${String(100_000 + row)}`,
  birthDate: `21/01/${2002 + (row % 15)}`,
});

test.for<[what: string, row: (index: number) => TypedPerson, duplicate?: number]>([
  ['the same person', () => HANA_ROW, ROWS - 1],
  ['the same names, and phones and dates that count up', draggedDown],
  [
    'the same given name and phone',
    (index) => ({ ...HANA_ROW, fatherName: nameOf(index), guardianFatherName: nameOf(index) }),
  ],
])(
  `${ROWS} rows with %s do not hold up the server`,
  { timeout: 4 * WITHIN_SECONDS * 1_000 },
  async ([what, rowOf, duplicate], { system }) => {
    const officer = await signInWith(system, { role: 'records_officer' });
    const other = await signInWith(system, { role: 'records_officer' });
    const file = peopleFile(...Array.from({ length: ROWS }, (_, index) => rowOf(index)));

    const begun = performance.now();
    let took: number | undefined;
    const checking = check(officer, file).finally(() => (took = performance.now() - begun));
    let longest = 0;
    while (took === undefined) {
      const asked = performance.now();
      expect((await other.get('/api/session')).status).toBe(200);
      longest = Math.max(longest, performance.now() - asked);
    }
    const { counts } = await checking;

    console.info(
      `${ROWS} rows with ${what} took ${Math.round(took)} ms, others waited ${Math.round(longest)} ms`,
      counts,
    );
    expect(counts).toMatchObject({ rows: ROWS, error: 0, ...(duplicate && { duplicate }) });
    expect(took).toBeLessThan(WITHIN_SECONDS * 1_000);
    expect(longest).toBeLessThan(OTHERS_WITHIN_MS);
  },
);

test('a row that was copied down the whole sheet lists only the first who are alike', async ({
  system,
}) => {
  const officer = await signInWith(system, { role: 'records_officer' });
  const batch = await check(officer, peopleFile(...Array<TypedPerson>(100).fill(HANA_ROW)));

  expect(batch.counts).toEqual({ rows: 100, error: 0, duplicate: 99, ready: 1 });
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
