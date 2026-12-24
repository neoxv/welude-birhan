import { readFileSync } from 'node:fs';
import { strToU8 } from 'fflate';
import { afterAll, beforeAll, expect, test } from 'vitest';
import type { TestClient } from '../support/client.ts';
import {
  cellsOf,
  HANA_ROW,
  HEADINGS,
  packed,
  partsOf,
  peopleFile,
  workbook,
  YONAS_ROW,
} from '../support/spreadsheets.ts';
import { startTestSystem, type TestSystem } from '../support/system.ts';
import { signInWith } from '../support/users.ts';

/** Files that are refused as a whole. Nothing of them is kept. */

let system: TestSystem;
let officer: TestClient;
beforeAll(async () => {
  system = await startTestSystem();
  officer = await signInWith(system, { role: 'records_officer' });
});
afterAll(() => system.stop());

const PEOPLE = { name: 'People', rows: [HEADINGS, cellsOf(YONAS_ROW)] };
const parts = () => partsOf(PEOPLE);
const SHEET = 'xl/worksheets/sheet1.xml';

const upload = async (file: Uint8Array, name?: string) => {
  const { status, body } = await officer.upload('/api/import/batches', file, name);
  return { status, code: body.code, fields: body.fields };
};

const texts = (['en', 'am'] as const).map(
  (language) =>
    JSON.parse(
      readFileSync(
        new URL(`../../../../packages/shared/locales/${language}/import.json`, import.meta.url),
        'utf8',
      ),
    ).errors as Record<string, string>,
);

/** The file with something else in place of a part, or with one more. */
const withPart = (path: string, part: string | Uint8Array) => packed({ ...parts(), [path]: part });
const inSheet = (from: string, to: string) =>
  withPart(
    SHEET,
    parts()[SHEET]!.replace(from, () => to),
  );

test.each<[what: string, code: string, file: () => Uint8Array]>([
  ['an empty file', 'not_a_workbook', () => new Uint8Array()],
  ['a text file', 'not_a_workbook', () => strToU8(HEADINGS.join(','))],
  ['a PDF file', 'not_a_workbook', () => strToU8('%PDF-1.7\n')],
  ['another kind of ZIP file', 'not_a_workbook', () => packed({ 'photo.txt': 'a photo' })],
  [
    'a LibreOffice file (.ods)',
    'not_a_workbook',
    () =>
      packed({
        mimetype: 'application/vnd.oasis.opendocument.spreadsheet',
        'content.xml': '<office:document-content/>',
      }),
  ],
  [
    'an old Excel file, or one with a password',
    'old_or_locked',
    () => new Uint8Array([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1, ...Array(504).fill(0)]),
  ],
  ['a file with macros', 'has_macros', () => withPart('xl/vbaProject.bin', 'code')],
  [
    'a file that says it can have macros',
    'has_macros',
    () =>
      withPart(
        '[Content_Types].xml',
        parts()['[Content_Types].xml']!.replace('sheet.main+xml', 'sheet.macroEnabled.main+xml'),
      ),
  ],
  ['old macros', 'has_macros', () => withPart('xl/macrosheets/sheet1.xml', '<macrosheet/>')],
  ['a file within the file', 'has_macros', () => withPart('xl/embeddings/object1.bin', 'x')],
  ['half a file', 'damaged', () => peopleFile(YONAS_ROW).slice(0, 1_500)],
  ['a broken sheet', 'damaged', () => inSheet('</sheetData>', '')],
  [
    'a sheet that is missing',
    'damaged',
    () => {
      return packed(Object.fromEntries(Object.entries(parts()).filter(([path]) => path !== SHEET)));
    },
  ],
  ['a text that is missing', 'damaged', () => inSheet('<v>1</v>', '<v>9999</v>')],
  ['the same row twice', 'damaged', () => inSheet('<row r="2"', '<row r="1"')],
  ['a row beyond the last', 'damaged', () => inSheet('<row r="2"', '<row r="99999999999"')],
  [
    'abbreviations that unfold without end',
    'damaged',
    () =>
      withPart(
        'xl/sharedStrings.xml',
        `<!DOCTYPE sst [<!ENTITY a "aaaa"><!ENTITY b "&a;&a;&a;">]>${parts()['xl/sharedStrings.xml']}`,
      ),
  ],
  [
    'a small file that unpacks to a huge one',
    'too_large',
    () => withPart('xl/worksheets/sheet2.xml', new Uint8Array(70 * 1024 * 1024)),
  ],
  [
    'one long text in every cell',
    'too_large',
    () => {
      const long = 'x'.repeat(900);
      return workbook({ rows: [HEADINGS, ...Array(1_000).fill(Array(48).fill(long))] });
    },
  ],
  [
    'other headings',
    'no_headings',
    () =>
      workbook({
        rows: [
          ['Name', 'Phone'],
          ['A', 'B'],
        ],
      }),
  ],
  ['an empty workbook', 'no_headings', () => workbook({ rows: [] })],
  ['the template as it is, or emptied', 'no_rows', () => peopleFile()],
  ['two sheets with people', 'several_sheets', () => workbook(PEOPLE, PEOPLE)],
])('refuses %s', async (_what, code, file) => {
  expect(await upload(file())).toMatchObject({ status: 400, code: `import.${code}` });
  for (const errors of texts) expect(errors[code]).toEqual(expect.any(String));
});

test('the content decides what a file is, and not its name', async () => {
  const pdf = strToU8('%PDF-1.7\n');
  expect(await upload(pdf, 'people.xlsx')).toMatchObject({ code: 'import.not_a_workbook' });
  expect(await upload(peopleFile(HANA_ROW), 'people.pdf')).toMatchObject({ status: 201 });
});

test('refuses a file that lies about how much it unpacks to', async () => {
  const huge = new Uint8Array(200 * 1024 * 1024).fill(32);
  const file = packed({ ...parts(), 'xl/sharedStrings.xml': huge });
  const view = new DataView(file.buffer, file.byteOffset, file.byteLength);
  let changed = 0;
  // The size stands in the header of each part and again in the table at the end.
  for (let i = 0; i < file.length - 30; i++) {
    const signature = view.getUint32(i, true);
    const at = signature === 0x04034b50 ? i + 22 : signature === 0x02014b50 ? i + 24 : undefined;
    if (at !== undefined && view.getUint32(at, true) === huge.length) {
      view.setUint32(at, 1_000, true);
      changed += 1;
    }
  }
  expect(changed).toBe(2);

  expect(await upload(file)).toMatchObject({ status: 400, code: 'import.damaged' });
});

test('takes 5,000 people and refuses one more', async () => {
  const people = (count: number) =>
    peopleFile(...Array.from({ length: count }, () => ({ givenName: 'Hana' })));

  expect(await upload(people(5_000))).toMatchObject({ status: 201 });
  expect(await upload(people(5_001))).toMatchObject({
    status: 400,
    code: 'import.too_many_rows',
  });
});

test('refuses a file of more than 5 MB', async () => {
  const file = new Uint8Array(5 * 1024 * 1024 + 1);
  expect(await upload(file)).toMatchObject({ status: 413, code: 'import.file_too_large' });
});

test('names each heading that is wrong by its column, without repeating it', async () => {
  const headings = [...HEADINGS];
  const place = (heading: string) => HEADINGS.indexOf(heading);
  headings[place('Gender')] = 'Sex of Hana';
  headings[place('Landmark')] = 'Phone';
  const person = cellsOf({ ...YONAS_ROW, landmark: 'Near the church' });

  const { status, code, fields } = await upload(workbook({ rows: [headings, person] }));

  expect([status, code]).toEqual([400, 'import.headings_wrong']);
  expect(fields).toEqual([
    { path: 'AO', message: 'twice' },
    { path: 'gender', message: 'missing' },
    { path: 'D', message: 'unknown' },
  ]);
});

test('refuses a request without a file', async () => {
  const { status, body } = await officer.post('/api/import/batches', { file: 'people' });
  expect([status, body.code]).toEqual([400, 'import.no_file']);

  const form = new FormData();
  form.append('other', new Blob(['x']), 'x.xlsx');
  const other = await officer.request('POST', '/api/import/batches', form);
  expect([other.status, other.body.code]).toEqual([400, 'import.upload_failed']);
});

test('keeps nothing of a refused file', async () => {
  const kept = (await officer.get('/api/import/batches')).body.items;
  // The two that were accepted above.
  expect(kept.map(({ counts }: { counts: { rows: number } }) => counts.rows).sort()).toEqual([
    1, 5_000,
  ]);
});
