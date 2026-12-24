import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import type { TestClient } from '../support/client.ts';
import { changed, SHEET, STRINGS } from '../support/hostile-files.ts';
import {
  cellsOf,
  check,
  HANA_ROW,
  HEADINGS,
  packed,
  partsOf,
  peopleFile,
  REGULAR_ROW,
  rowsOf,
  type TypedPerson,
  workbook,
  YONAS_ROW,
} from '../support/spreadsheets.ts';
import { startTestSystem, type TestSystem } from '../support/system.ts';
import { signInWith } from '../support/users.ts';

/** Files that are made, or broken, so that they do harm. The server stays up and answers others. */

let system: TestSystem;
let officer: TestClient;
beforeAll(async () => {
  system = await startTestSystem();
  officer = await signInWith(system, { role: 'records_officer' });
});
afterAll(() => system.stop());

describe('one bad cell does not keep the others out', () => {
  const EMOJI = '\u{1F600}';
  test.each<[what: string, cells: TypedPerson]>([
    ['half a character', { givenName: '_xD83D_' }],
    ['half a character within a text', { givenName: 'Yo_xDE00_1' }],
    ['a text cut within a character', { landmark: `x${EMOJI.repeat(800)}` }],
    ['a text in the cell cut so', { landmark: { inline: `x${EMOJI.repeat(1500)}` } }],
    ['a character that is none', { givenName: '\u0000_x0000_1' }],
  ])('%s', async (_what, cells) => {
    const { id } = await check(officer, peopleFile(HANA_ROW, { ...YONAS_ROW, ...cells }));

    const [good, bad] = await rowsOf(officer, id);
    expect(good).toMatchObject({ number: 2, state: 'ready' });
    expect(bad).toMatchObject({ number: 3, state: 'error' });
    expect(bad.problems).toMatchObject([{ column: Object.keys(cells)[0] }]);
  });

  test.each<[what: string, file: () => Uint8Array]>([
    ['a reference to half a character', () => changed(STRINGS, 'Yonas', '1&#xD83D;')],
    ['a reference to no character', () => changed(STRINGS, 'Yonas', '1&#0;&#99999999;')],
    [
      'a text that is missing',
      () => changed(SHEET, /<c r="A2" t="s"><v>\d+</, broken('s', '9999')),
    ],
    ['a number that is none', () => changed(SHEET, /<c r="A2" t="s"><v>\d+</, broken('n', 'x'))],
  ])('%s', async (_what, file) => {
    const { id } = await check(officer, file());

    const [row] = await rowsOf(officer, id);
    expect(row).toMatchObject({ number: 2, state: 'error', problems: [{ column: 'givenName' }] });
  });

  const broken = (type: string, value: string) => `<c r="A2" t="${type}"><v>${value}<`;
});

test('cells that an array formula fills are formulas as well', async () => {
  const file = (ref: string) => {
    const made = partsOf({
      rows: [
        HEADINGS,
        cellsOf({ ...YONAS_ROW, givenName: { formula: 'X1:X3', result: 'Yonas' } }),
        cellsOf(REGULAR_ROW),
        cellsOf(HANA_ROW),
      ],
    });
    return packed({ ...made, [SHEET]: made[SHEET]!.replace('<f>', `<f t="array" ref="${ref}">`) });
  };
  const formulasIn = async (ref: string) => {
    const { id } = await check(officer, file(ref));
    return (await rowsOf(officer, id)).map(({ problems }) =>
      problems.map(({ column, code }: { column: string; code: string }) => `${column} ${code}`),
    );
  };

  expect(await formulasIn('A2')).toEqual([['givenName import.formula'], [], []]);
  expect(await formulasIn('A2:A3')).toEqual([
    ['givenName import.formula'],
    ['givenName import.formula'],
    [],
  ]);
  expect((await formulasIn('A2:B3'))[1]).toEqual([
    'givenName import.formula',
    'fatherName import.formula',
  ]);
});

test('of very many wrong headings, the first ones are named', async () => {
  const wrong = Array.from({ length: 5_000 }, (_, index) => `Other ${index}`);
  const file = workbook({
    rows: [
      [...HEADINGS, ...wrong],
      [...cellsOf(YONAS_ROW), ...wrong],
    ],
  });

  const { status, body } = await officer.upload('/api/import/batches', file);

  expect([status, body.code]).toEqual([400, 'import.headings_wrong']);
  expect(body.fields).toHaveLength(21);
  expect(body.fields[0]).toEqual({ path: 'AW', message: 'unknown' });
  expect(body.fields.at(-1)).toEqual({ path: '', message: 'more' });
});

test('an answer stays short, whatever is in the cells', async () => {
  const long = 'Yonas '.repeat(200);
  const names = { givenName: long, fatherName: long, grandfatherName: long };
  const example = { givenName: 'Abebe', fatherName: 'Example', grandfatherName: 'Example' };
  const people = Array.from({ length: 60 }, () => ({ ...HANA_ROW, ...names }));
  const batch = await check(
    officer,
    peopleFile(...Array<TypedPerson>(1_000).fill(example), ...people),
  );

  expect(batch.exampleRows).toHaveLength(20);
  const { body } = await officer.get(`/api/import/batches/${batch.id}/rows`);
  expect(body.items).toHaveLength(50);
  expect(JSON.stringify(body).length).toBeLessThan(300_000);
});
