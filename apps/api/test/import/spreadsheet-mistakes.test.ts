import { afterAll, beforeAll, expect, test } from 'vitest';
import type { TestClient } from '../support/client.ts';
import {
  cellsOf,
  check,
  HANA_ROW,
  HEADINGS,
  packed,
  partsOf,
  peopleFile,
  problemsOf,
  REGULAR_ROW,
  rowsOf,
  type TypedPerson,
  workbook,
  YONAS_ROW,
} from '../support/spreadsheets.ts';
import { startTestSystem, type TestSystem } from '../support/system.ts';
import { signInWith } from '../support/users.ts';

/** What happens to people who type paper forms into a spreadsheet, and to the spreadsheet. */

let system: TestSystem;
let officer: TestClient;
beforeAll(async () => {
  system = await startTestSystem();
  officer = await signInWith(system, { role: 'hr_officer' });
});
afterAll(() => system.stop());

const statesOf = async (file: Uint8Array) => {
  const { id } = await check(officer, file);
  return (await rowsOf(officer, id)).map(({ number, state }) => `${number} ${state}`);
};

test.each<[what: string, cells: TypedPerson]>([
  [
    'stray spaces, also those that nobody sees',
    { givenName: '  Yonas\u00a0\u200b ', phone: ' 0911\n234567 ' },
  ],
  ['a phone that Excel took for a number', { phone: 911234567 }],
  ['a phone with the code of the country as a number', { phone: 251911234567 }],
  ['a year that Excel took for a number', { birthDate: 2000 }],
  ['a date with other signs between', { birthDate: '1-1-2000' }],
  ['a month and a year', { birthDate: '01/2000' }],
  ['the calendar named', { birthDate: '01/01/2000 E.C.' }],
  ['an estimated age', { birthDate: null, estimatedAge: 19 }],
  ['a list item in small letters', { gender: 'male', educationLevel: "bachelor's  degree" }],
  ['several skills', { skills: 'Voice, writing' }],
  ['a text in the cell itself', { fatherName: { inline: 'Tesfaye' } }],
])('takes %s', async (_what, cells) => {
  expect(await problemsOf(officer, { ...YONAS_ROW, ...cells })).toEqual([[]]);
});

test.each<[what: string, cells: TypedPerson, problems: string[]]>([
  ['an empty name', { fatherName: ' ' }, ['fatherName import.missing']],
  ['a name with a number', { givenName: 'Yonas 2' }, ['givenName import.name_wrong']],
  [
    'a date that Excel changed',
    { birthDate: { date: 39337 } },
    ['birthDate import.changed_to_date'],
  ],
  ['a phone that became a date', { phone: { date: 39337 } }, ['phone import.changed_to_date']],
  [
    'a number that Excel rounded',
    { oldPaperId: 9.11234567e20 },
    ['oldPaperId import.changed_number'],
  ],
  ['a formula', { givenName: { formula: 'A1', result: 'Yonas' } }, ['givenName import.formula']],
  ['an error', { phone: { error: '#REF!' } }, ['phone import.cell_error']],
  ['a date with words', { birthDate: 'about 2000' }, ['birthDate import.date_wrong']],
  ['two digits for the year', { birthDate: '01/01/00' }, ['birthDate import.date_wrong']],
  ['a month too many', { birthDate: '01/14/2000' }, ['birthDate import.no_such_month']],
  [
    'a day that Pagume does not have',
    { birthDate: '06/13/2000' },
    ['birthDate import.no_such_day'],
  ],
  ['a year long ago', { birthDate: '1200' }, ['birthDate import.year_out_of_range']],
  ['neither birth date nor age', { birthDate: null }, ['birthDate import.missing']],
  ['both', { estimatedAge: '19' }, ['estimatedAge import.date_and_age']],
  ['an age in words', { birthDate: null, estimatedAge: 'old' }, ['estimatedAge import.age_wrong']],
  ['half a year', { birthDate: null, estimatedAge: 19.5 }, ['estimatedAge import.age_wrong']],
  ['too few digits', { phone: '0911 23' }, ['phone import.phone_wrong']],
  ['something not on the list', { occupation: 'Pilot' }, ['occupation import.not_in_list']],
  ['one unknown skill', { skills: 'Voice, Dancing' }, ['skills import.not_in_list']],
  ['a very long text', { landmark: 'x'.repeat(101) }, ['landmark import.text_wrong']],
  [
    'an emergency contact without a phone',
    { emergencyName: 'Sara Girma' },
    ['emergencyPhone import.missing'],
  ],
  [
    'a consent without a day',
    { consentMethod: 'By phone' },
    ['consentDate import.missing', 'guardianGivenName family.not_responsible'],
  ],
  [
    'several at once',
    { givenName: null, gender: 'Boy', phone: '1' },
    ['givenName import.missing', 'gender import.not_in_list', 'phone import.phone_wrong'],
  ],
])('says what is wrong with %s', async (_what, cells, problems) => {
  // A Member, so that the old paper ID may be filled in.
  const person = 'oldPaperId' in cells ? REGULAR_ROW : YONAS_ROW;
  const [found] = await problemsOf(officer, { ...person, ...cells });
  expect([...found!].sort()).toEqual([...problems].sort());
});

test('a name in Amharic script is refused by its cell', async () => {
  const amharic = String.fromCodePoint(0x1203, 0x1293);
  expect(await problemsOf(officer, { ...YONAS_ROW, givenName: amharic })).toEqual([
    ['givenName import.name_wrong'],
  ]);
});

test('rows keep the numbers of the spreadsheet, whatever is above, between or left out', async () => {
  const file = workbook({
    rows: [
      ['People of the Sunday school'],
      [],
      HEADINGS,
      cellsOf({
        ...HANA_ROW,
        givenName: 'Abebe',
        fatherName: 'Example',
        grandfatherName: 'example',
      }),
      cellsOf(YONAS_ROW),
      [],
      [' ', '\u00a0'],
      cellsOf(HANA_ROW),
    ],
  });
  const batch = await check(officer, file);

  expect(batch.exampleRows).toEqual([4]);
  expect(batch.counts.rows).toBe(2);
  expect(await statesOf(file)).toEqual(['5 ready', '8 ready']);
});

test('columns can be moved, and optional ones left out', async () => {
  const columns = [
    'phone',
    'gender',
    'fatherName',
    'birthDate',
    'grandfatherName',
    'givenName',
  ] as const;
  const headings = [
    'PHONE',
    'gender ',
    'fathers name',
    'Birth  date (E.C.)',
    "Grandfather's Name",
    'Given name',
  ];
  const batch = await check(
    officer,
    workbook({ rows: [headings, columns.map((column) => YONAS_ROW[column]!)] }),
  );

  expect(batch.counts).toMatchObject({ rows: 1, ready: 1 });
  expect(batch.absentColumns).toContain('category');
  expect(batch.absentColumns).not.toContain('phone');
});

test('a hidden row is checked like the others, and marked', async () => {
  const file = workbook({
    rows: [HEADINGS, cellsOf(HANA_ROW), { cells: cellsOf(YONAS_ROW), hidden: true }],
  });
  const { id } = await check(officer, file);

  expect((await rowsOf(officer, id)).map(({ notices }) => notices)).toEqual([[], ['hidden_row']]);
});

test('merged cells are named in every row that they cover', async () => {
  const column = HEADINGS.indexOf("Father's name");
  expect(column).toBe(1);
  const file = workbook({
    rows: [
      HEADINGS,
      cellsOf(YONAS_ROW),
      cellsOf({ ...HANA_ROW, fatherName: null }),
      cellsOf(REGULAR_ROW),
    ],
    merged: ['B2:B3'],
  });
  const { id } = await check(officer, file);

  expect((await rowsOf(officer, id)).map(({ problems }) => problems)).toEqual([
    [{ column: 'fatherName', code: 'import.merged' }],
    [{ column: 'fatherName', code: 'import.merged' }],
    [],
  ]);
});

test('a merge of a whole sheet is no more work than one of a few cells', async () => {
  const file = workbook({ rows: [HEADINGS, cellsOf(YONAS_ROW)], merged: ['A1:XFD1048576'] });
  const { id } = await check(officer, file);
  expect((await rowsOf(officer, id))[0].problems.length).toBeGreaterThan(40);
});

test('reads files that other programs write in another way', async () => {
  // Allowed by the standard: a prefix for every element, paths from the top, texts in pieces.
  const parts = partsOf({
    rows: [HEADINGS, cellsOf({ ...REGULAR_ROW, bylawsAccepted: { yes: true } })],
  });
  const file = packed({
    ...parts,
    'xl/_rels/workbook.xml.rels': parts['xl/_rels/workbook.xml.rels']!.replaceAll(
      /Target="/g,
      'Target="/xl/',
    ),
    'xl/worksheets/sheet1.xml': parts['xl/worksheets/sheet1.xml']!.replaceAll(
      /<(\/?)(\w)/g,
      '<$1x:$2',
    ).replace('xmlns=', 'xmlns:x='),
    'xl/sharedStrings.xml': parts['xl/sharedStrings.xml']!.replace(
      '<si><t xml:space="preserve">Meron</t></si>',
      '<si><r><rPr><b/></rPr><t>Me</t></r><r><t>ron_x000D_</t></r><rPh><t>MERON</t></rPh></si>',
    ),
  });
  const { id } = await check(officer, file);
  expect(await rowsOf(officer, id)).toMatchObject([
    { name: 'Meron Kebede Assefa', state: 'ready', problems: [] },
  ]);
});

test('other sheets do not matter, such as those of the template', async () => {
  const file = workbook(
    {
      name: 'Notes',
      rows: [['Typed by the volunteers'], ['Phone', 'Gender', 'Status', 'Category']],
    },
    { name: 'People', rows: [HEADINGS, cellsOf(YONAS_ROW)] },
  );
  expect(await statesOf(file)).toEqual(['2 ready']);
});

test('texts that look like formulas are kept as texts', async () => {
  const { id } = await check(officer, peopleFile({ ...YONAS_ROW, landmark: '=1+1' }));
  expect(await rowsOf(officer, id)).toMatchObject([{ state: 'ready' }]);
});
