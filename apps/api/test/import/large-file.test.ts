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
/** What someone waits for at most. A computer of 2024 takes a few seconds. */
const WITHIN_SECONDS = 60;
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

test(
  'a row that was copied down the whole sheet does not hold up the server',
  { timeout: 2 * WITHIN_SECONDS * 1_000 },
  async ({ system }) => {
    const officer = await signInWith(system, { role: 'records_officer' });

    const begun = performance.now();
    const batch = await check(officer, peopleFile(...Array<TypedPerson>(ROWS).fill(HANA_ROW)));
    const took = performance.now() - begun;

    console.info(`${ROWS} rows with the same person took ${Math.round(took)} ms`);
    expect(took).toBeLessThan(WITHIN_SECONDS * 1_000);
    expect(batch.counts).toEqual({
      rows: ROWS,
      error: 0,
      duplicate: ROWS - 1,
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
  },
);
