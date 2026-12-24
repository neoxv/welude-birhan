import { expect } from 'vitest';
import { checkIn, createProgram, openSession } from '../support/attendance.ts';
import { codesOf } from '../support/cards.ts';
import { file, FIRST_SEMESTER } from '../support/membership.ts';
import { bornOn, register, YONAS } from '../support/people.ts';
import { search } from '../support/searching.ts';
import { check, HANA_ROW, peopleFile, REGULAR_ROW, tryToCommit } from '../support/spreadsheets.ts';
import { test } from '../support/test.ts';
import { signInWith } from '../support/users.ts';

/**
 * The largest file enters the register in one transaction, while others go on with their work. Whoever
 * records people waits until it ends, because each newcomer is compared with everyone. Whoever files
 * a Form for the same Section and year waits for the end of it, which is when numbers are given.
 */

const ROWS = 5_000;
/** What the officer, and those who register people meanwhile, wait for at most. */
const WITHIN_SECONDS = 60;
/** How long everyone may wait who neither registers people nor files Forms. */
const OTHERS_WITHIN_MS = 1_500;

const SOUNDS = ['Ba', 'De', 'Fi', 'Go', 'Ku', 'La', 'Me', 'Ni', 'Ro', 'Su'];
/** A different name for each number. */
const nameOf = (number: number) =>
  [...String(number).padStart(4, '0')]
    .map((digit, index) => (index ? SOUNDS[Number(digit)]!.toLowerCase() : SOUNDS[Number(digit)]!))
    .join('');

test(
  `commits ${ROWS} rows while others work`,
  { timeout: 5 * WITHIN_SECONDS * 1_000 },
  async ({ system }) => {
    const officer = await signInWith(system, { role: 'records_officer' });
    const other = await signInWith(system, { role: 'records_officer' });
    const operator = await signInWith(system, { role: 'hr_officer' });
    const session = await openSession(operator, await createProgram(system, 'Sunday school'));
    const atTheDoor = await openSession(operator, await createProgram(system, 'Liturgy'));
    const applicants: string[] = [];
    for (let number = 0; number < 100; number++) {
      applicants.push(
        await register(other, {
          ...bornOn(YONAS, '1996-10-20'),
          ...{ givenName: nameOf(9_999 - number), fatherName: nameOf(9_000 - number) },
          contact: { phones: [`0944${String(100_000 + number)}`] },
        }),
      );
    }
    const cards = await codesOf(operator, ...applicants);
    const fileFrom = (first: number) =>
      peopleFile(...Array.from({ length: ROWS }, (_, index) => rowOf(first + index)));
    const rowOf = (index: number) => ({
      ...(index % 2 ? HANA_ROW : REGULAR_ROW),
      ...(index % 4 === 0 && { yearJoined: '01/01/2019', regularSince: null }),
      ...(index % 4 === 2 && { yearJoined: '2008', regularSince: '2012' }),
      givenName: nameOf(index),
      fatherName: nameOf((index * 7 + 13) % 10_000),
      phone: `0911${String(100_000 + index)}`,
      // Two children to a guardian.
      ...(index % 2 && {
        guardianGivenName: nameOf(((index >> 2) * 3 + 5) % 10_000),
        guardianPhone: `0922${String(100_000 + (index >> 2))}`,
      }),
    });
    const { id, readyRows } = await check(officer, fileFrom(0));
    expect(readyRows.length).toBeGreaterThan(0.95 * ROWS);

    const begun = performance.now();
    let took: number | undefined;
    const committing = tryToCommit(officer, id, readyRows).finally(
      () => (took = performance.now() - begun),
    );
    const waits = {
      ...{ scan: [], checkIn: [], view: [], search: [], batch: [] },
      ...{ form: [], registration: [] },
    } as Record<
      'scan' | 'checkIn' | 'view' | 'search' | 'batch' | 'form' | 'registration',
      number[]
    >;
    const see = async (path: string) => expect((await other.get(path)).status).toBe(200);
    /** Someone who does one thing after the other until the commit has ended. */
    const goOn = async (what: keyof typeof waits, work: (number: number) => Promise<unknown>) => {
      for (let number = 0; took === undefined && number < applicants.length; number++) {
        const asked = performance.now();
        await work(number);
        waits[what].push(performance.now() - asked);
        await new Promise((resolve) => setTimeout(resolve, 100));
      }
    };
    await Promise.all([
      goOn('scan', async (number) => {
        const scans = `/api/attendance/sessions/${atTheDoor}/scans`;
        const { body } = await operator.post(scans, { text: cards[number] });
        expect(body.outcome).toBe('checked_in');
      }),
      goOn('checkIn', (number) => checkIn(operator, session, applicants[number]!)),
      goOn('view', (number) => see(`/api/people/${applicants[number]}`)),
      goOn('search', async (number) => {
        const { body } = await search(other, { text: nameOf(9_999 - number) });
        expect(body.total).toBeGreaterThan(0);
      }),
      goOn('batch', () => see(`/api/import/batches/${id}/rows`)),
      goOn('form', async (number) => {
        expect((await file(other, applicants[number]!, FIRST_SEMESTER)).status).toBe(201);
      }),
      goOn('registration', (number) =>
        register(other, {
          ...{ ...YONAS, givenName: nameOf(8_999 - number), fatherName: nameOf(7_000 - number) },
          contact: { phones: [`0955${String(100_000 + number)}`] },
        }),
      ),
    ]);
    const { status, body } = await committing;

    const longest = Object.fromEntries(
      Object.entries(waits).map(([what, all]) => [
        what,
        `${Math.round(Math.max(...all))} ms, longest of ${all.length}`,
      ]),
    );
    console.info(`${readyRows.length} rows took ${Math.round(took!)} ms. Waits:`, longest);
    expect(status).toBe(201);
    expect(body.commit.rows + body.waiting.length).toBe(readyRows.length);
    expect(body.commit.rows).toBeGreaterThan(0.95 * ROWS);
    expect(took!).toBeLessThan(WITHIN_SECONDS * 1_000);
    for (const what of ['scan', 'checkIn', 'view', 'search', 'batch'] as const) {
      expect(Math.max(...waits[what]), what).toBeLessThan(OTHERS_WITHIN_MS);
    }

    // The answer was lost, so the officer sends the same request again.
    const again = await tryToCommit(officer, id, readyRows);
    expect(again.body).toMatchObject({ before: body.commit.rows });
    expect(again.body.commit).toBeNull();

    // Another file of the same size, with other people, when the register is no longer empty.
    const next = await check(officer, fileFrom(ROWS));
    expect(next.readyRows.length).toBeGreaterThan(0.95 * ROWS);
    const started = performance.now();
    const { body: second } = await tryToCommit(officer, next.id, next.readyRows);
    const tookNext = performance.now() - started;
    console.info(`The next ${second.commit.rows} rows took ${Math.round(tookNext)} ms`);
    expect(tookNext).toBeLessThan(WITHIN_SECONDS * 1_000);
  },
);
