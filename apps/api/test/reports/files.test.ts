import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import amharic from '../../../../packages/shared/locales/am/reports.json' with { type: 'json' };
import amharicMembership from '../../../../packages/shared/locales/am/membership.json' with { type: 'json' };
import amharicPeople from '../../../../packages/shared/locales/am/people.json' with { type: 'json' };
import amharicSettings from '../../../../packages/shared/locales/am/settings.json' with { type: 'json' };
import type { TestClient } from '../support/client.ts';
import { CHILD_FORM, FIRST_SEMESTER, registerMember } from '../support/membership.ts';
import { bornOn, HANA, register, YONAS } from '../support/people.ts';
import {
  inflated,
  listed,
  readCsv,
  readPages,
  readWorkbook,
  save,
  saved,
  summary,
} from '../support/reports.ts';
import { startTestSystem, type TestSystem } from '../support/system.ts';
import { signInWith } from '../support/users.ts';

const LONG = ['Woldegebrielhailemariamteklehaimanotgebremeskelzewdugebreabx', 'Tekle Haimanot'];

let system: TestSystem;
let officer: TestClient;
let hana: { id: string; memberNumber: string };
let yonas: { id: string; memberNumber: string };
beforeAll(async () => {
  system = await startTestSystem();
  officer = await signInWith(system, { role: 'records_officer' });
  hana = await registerMember(officer, HANA, CHILD_FORM);
  yonas = await registerMember(
    officer,
    { ...bornOn(YONAS, '1998-03-10', 'year'), contact: { phones: ['+44 20 7946 0000'] } },
    FIRST_SEMESTER,
  );
  await register(officer, {
    ...bornOn(YONAS, '1990-01-01'),
    givenName: LONG[0],
    fatherName: LONG[1],
    contact: { phones: ['0911 23 45 67', '0922 23 45 67'] },
  });
});
afterAll(() => system.stop());

/** Someone who reads Amharic, with the same access. */
async function amharicOfficer() {
  const browser = await signInWith(system, { role: 'hr_officer' });
  const { status } = await browser.patch('/api/preferences', { language: 'am' });
  expect(status).toBe(200);
  return browser;
}

const detailed = { withPersonalDetails: true };
const HEADINGS = ['Name', 'Member Number', 'Section', 'Category', 'Status'];
const PERSONAL = ['Gender', 'Birth date', 'Age', 'Phone'];

describe('the list as a file', () => {
  const rows = () => [
    ['Hana Dawit Alemu', hana.memberNumber, 'Children', 'Child', 'Active'],
    [`${LONG.join(' ')} Bekele`, '', 'Adults', 'Learner', ''],
    ['Yonas Tesfaye Bekele', yonas.memberNumber, 'Youth', 'Candidate', 'Probation'],
  ];

  test('CSV has a row for each person, and can be opened in Excel', async () => {
    const { file, headers } = await saved(officer, 'members/list', { format: 'csv' });

    expect(headers.get('content-type')).toBe('text/csv; charset=utf-8');
    expect(headers.get('content-disposition')).toBe(
      'attachment; filename="member-list-2026-12-20.csv"',
    );
    expect(headers.get('cache-control')).toBe('no-store');
    expect(readCsv(file)).toEqual([HEADINGS, ...rows()]);
  });

  test('Excel has the same rows, and says beside them what they are', async () => {
    const { file } = await saved(officer, 'members/list', {
      format: 'xlsx',
      search: { minAge: 5, text: 'bekele' },
      day: '2026-12-20',
    });
    const [people, about] = await readWorkbook(file);
    expect(people!.rows).toEqual([
      HEADINGS,
      ...rows()
        .slice(1)
        .map((row) => row.map((cell) => cell || null)),
    ]);
    expect(about!.rows).toEqual(
      expect.arrayContaining([
        ['Day of the report', '11 Tahsas 2019 E.C.'],
        ['Age from', '5'],
        ['Search', 'bekele'],
        ['Number of people', 2],
      ]),
    );
  });

  test('PDF has the same rows', async () => {
    const { file } = await saved(officer, 'members/list', { format: 'pdf' });
    const [page, ...others] = await readPages(file);

    expect(others).toEqual([]);
    expect(page).toContain('Members and Learners');
    expect(page).toContain('11 Tahsas 2019 E.C.');
    for (const heading of HEADINGS) expect(page).toContain(heading);
    expect(page).toContain(`Hana Dawit Alemu ${hana.memberNumber} Children Child Active`);
    expect(page!.replaceAll(' ', '')).toContain(`${LONG.join('').replaceAll(' ', '')}Bekele`);
    expect(page).toContain('Page 1 of 1');
  });

  test('personal details are added when asked for, and dates follow the calendar', async () => {
    const { file } = await saved(officer, 'members/list', { format: 'csv', ...detailed });
    const [headings, ...people] = readCsv(file);

    expect(headings).toEqual([...HEADINGS, ...PERSONAL]);
    expect(people.map((row) => row.slice(5))).toEqual([
      ['Female', '21 Meskerem 2009 E.C.', '10', '+251 92 200 0001'],
      ['Male', '23 Tahsas 1982 E.C.', '36', '+251 91 123 4567'],
      // From abroad: digits alone would turn into a rounded number in Excel.
      ['Male', '1990 E.C. (approximate)', '28', "'+442079460000"],
    ]);
    await officer.patch('/api/preferences', { calendar: 'gregorian' });
    const gregorian = await saved(officer, 'members/list', {
      format: 'xlsx',
      ...detailed,
      day: '2026-12-20',
    });
    await officer.patch('/api/preferences', { calendar: 'ethiopian' });
    const [sheet] = await readWorkbook(gregorian.file);
    expect(sheet!.rows[1]!.slice(5)).toEqual([
      ...['Female', '1 October 2016 G.C.', 10, '+251 92 200 0001'],
    ]);
    expect(sheet!.rows[3]!.at(-1)).toBe('+442079460000');
  });

  test('a list of nobody is a file that says so', async () => {
    const asked = { search: { category: 'honorary' } };
    const csv = await saved(officer, 'members/list', { ...asked, format: 'csv' });
    expect(readCsv(csv.file)).toEqual([HEADINGS]);
    const pdf = await saved(officer, 'members/list', { ...asked, format: 'pdf' });
    expect((await readPages(pdf.file))[0]).toContain('Nobody');
    const xlsx = await saved(officer, 'members/list', { ...asked, format: 'xlsx' });
    expect((await readWorkbook(xlsx.file))[0]!.rows).toEqual([HEADINGS]);
  });
});

test('everything but the names is in Amharic for whoever reads Amharic', async () => {
  const browser = await amharicOfficer();
  const words = [
    amharicPeople.fields.sectionId,
    amharicMembership.fields.category,
    amharicMembership.categories.child,
    amharicMembership.statuses.active,
    amharicSettings.sections.children,
    amharicPeople.genders.female,
  ];
  const { file } = await saved(browser, 'members/list', { format: 'csv', ...detailed });
  const text = readCsv(file).flat();
  for (const word of words) expect(text).toContain(word);
  expect(text).toContain('Hana Dawit Alemu');

  const pdf = await saved(browser, 'members/list', { format: 'pdf', ...detailed });
  const [page] = await readPages(pdf.file);
  for (const word of [...words, amharic.members.title]) expect(page).toContain(word);
  expect(page).toMatch(/2019 \p{Script=Ethiopic}+/u);
  // The font is in the file, so that it looks the same everywhere.
  expect(Buffer.from(pdf.file).toString('latin1')).toMatch(/FontFile2/);

  const xlsx = await saved(browser, 'members/summary', { format: 'xlsx' });
  const cells = (await readWorkbook(xlsx.file)).flatMap(({ rows }) => rows.flat());
  for (const word of words) expect(cells).toContain(word);
});

test('no text can become a formula, also a name from the settings', async () => {
  const { items } = (await officer.get('/api/sections')).body;
  const administrator = await system.signInAsAdministrator();
  const adults = items.find(({ code }: { code: string }) => code === 'adults');
  const names = [
    ...['=1+1', '+1+1', '-1+1', '@SUM(1)', '=HYPERLINK("http://example.org","a")'],
    ...['\uFF1D1+1', '+251 91 123 4567+1'],
  ];
  for (const name of names) {
    const changed = await administrator.patch(`/api/sections/${adults.id}`, { name });
    expect(changed.status, name).toBe(200);
    const csv = await saved(officer, 'members/list', { format: 'csv' });
    expect(readCsv(csv.file)[2]![2]).toBe(`'${name}`);
    const { file } = await saved(officer, 'members/list', { format: 'xlsx' });
    const [sheet] = await readWorkbook(file);
    expect(sheet!.rows[2]![2]).toBe(name);
    expect(inflated(file)).not.toMatch(/<f[ >]/);
  }
  await administrator.patch(`/api/sections/${adults.id}`, { name: 'Adults' });
});

describe('the summary as a file', () => {
  test('has the numbers that the page shows, and the list has as many people', async () => {
    const { total } = await summary(officer);
    expect(total).toEqual({ members: 2, terminated: 0, learners: 1 });

    const { file, headers } = await saved(officer, 'members/summary', { format: 'xlsx' });
    expect(headers.get('content-disposition')).toContain('member-summary-2026-12-20.xlsx');
    const [sheet] = await readWorkbook(file);
    const { rows } = sheet!;
    expect(rows).toEqual(
      expect.arrayContaining([
        ['Category', 'Members', 'Terminated', 'Learners', 'Total'],
        ['Child', 1, 0, 0, 1],
        ['Candidate', 1, 0, 0, 1],
        ['Learner', 0, 0, 1, 1],
        ['Probation', 1, 0, 0, 1],
        ['Youth', 1, 0, 0, 1],
        ['Male', 1, 0, 1, 2],
      ]),
    );
    expect(rows.filter(([first]) => first === 'Total')).toEqual(
      Array(4).fill(['Total', 2, 0, 1, 3]),
    );
    expect(await listed(officer)).toHaveLength(3);

    const [page] = await readPages(
      (await saved(officer, 'members/summary', { format: 'pdf' })).file,
    );
    expect(page).toContain('Candidate 1 0 0 1');
    expect(page).toContain('Total 2 0 1 3');
  });

  test('is not offered as CSV', async () => {
    for (const report of ['members/summary', 'school/totals'] as const) {
      const { status, body } = await save(officer, report, { format: 'csv' });
      expect([status, body.code]).toEqual([400, 'app.invalid_request']);
    }
  });
});
