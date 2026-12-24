import { readCsv, readPages } from '../apps/api/test/support/reports.ts';
import amharicAttendance from '../packages/shared/locales/am/attendance.json' with { type: 'json' };
import amharic from '../packages/shared/locales/am/attendanceReports.json' with { type: 'json' };
import amharicCalendar from '../packages/shared/locales/am/calendar.json' with { type: 'json' };
import amharicPreferences from '../packages/shared/locales/am/preferences.json' with { type: 'json' };
import amharicReports from '../packages/shared/locales/am/reports.json' with { type: 'json' };
import { save, threeSundays } from './support/sundays.ts';
import { expect, expectAccessible, openMenu, type Page, test } from './support/test.ts';
import { signInAs } from './support/users.ts';

const PEOPLE = 'Attendance by person';
/** By their tag, because a phone hides those that are empty. */
const cellsOf = (page: Page, table: string, row: string) =>
  page.getByRole('table', { name: table }).getByRole('row').filter({ hasText: row }).locator('td');

test('an officer sees who stays away, by month, year or days, and saves it', async ({
  page,
  system,
}) => {
  const { aaliyah, aaron, program } = await threeSundays(page, system);
  await page.goto('/reports');
  await page.getByRole('link', { name: 'Attendance', exact: true }).click();

  // At first, the month so far: 9 Tir is the 17th of January.
  await expect(page.getByLabel('Month', { exact: true })).toHaveValue('5');
  await expect(page.getByLabel('Year', { exact: true })).toHaveValue('2019');
  await page.getByLabel('Program', { exact: true }).selectOption(program);
  await expect(page.getByText('2 closed Sessions')).toBeVisible();
  await expect(cellsOf(page, PEOPLE, aaron.name)).toHaveText([
    ...['Youth', '', '0', '0', '0', '2', '0%', '0', '2', 'Not in this period'],
  ]);

  await page.getByLabel('Month', { exact: true }).selectOption('The whole year');
  await page.getByRole('button', { name: 'Show this period' }).click();
  await expect(page.getByText('3 closed Sessions')).toBeVisible();
  await expect(cellsOf(page, PEOPLE, aaliyah.name)).toHaveText([
    ...['Youth', '', '2', '1', '0', '0', '100%', '0', '0', '9 Tir 2019 E.C.'],
  ]);
  await expect(cellsOf(page, PEOPLE, aaron.name)).toHaveText([
    ...['Youth', '', '1', '0', '0', '2', '33%', '0', '2', '25 Tahsas 2019 E.C.'],
  ]);
  await expect(page.getByRole('heading', { name: /How the attendance rate/ })).toBeVisible();
  await expect(page.getByText('Late counts as having come.')).toBeVisible();
  await expectAccessible(page);

  await page.getByLabel('Absent in a row').selectOption('At least 2 times');
  await expect(cellsOf(page, PEOPLE, aaliyah.name)).toHaveCount(0);
  await expect(cellsOf(page, PEOPLE, aaron.name).first()).toBeVisible();
  await page.reload();
  await expect(page.getByLabel('Absent in a row')).toHaveValue('2');
  const csv = await save(page, 'The people as CSV');
  expect(csv.name).toBe('attendance-people-2027-01-17.csv');
  const saved = readCsv(csv.file).map(([name]) => name);
  expect(saved).toContain(aaron.name);
  expect(saved).not.toContain(aaliyah.name);
  const pdf = await save(page, 'The summary as PDF');
  expect((await readPages(pdf.file))[0]).toContain(program);

  await page
    .getByRole('navigation', { name: 'Lists' })
    .getByRole('link', { name: 'Sessions' })
    .click();
  const sessions = page.getByRole('table', { name: 'Attendance by Session' });
  await expect(sessions.getByRole('rowheader')).toHaveText([
    '9 Tir 2019 E.C., 09:00',
    '2 Tir 2019 E.C., 09:00',
    '25 Tahsas 2019 E.C., 09:00',
  ]);
  await expectAccessible(page);

  // Two days of the user's own choice.
  await page.getByRole('radio', { name: 'Other days' }).click();
  const last = page.getByRole('group', { name: 'Last day' });
  await last.getByLabel('Day', { exact: true }).fill('10');
  await page.getByRole('button', { name: 'Show this period' }).click();
  await expect(last.getByText('A report is about today or a day in the past.')).toBeVisible();
  await last.getByLabel('Day', { exact: true }).fill('2');
  await page.getByRole('button', { name: 'Show this period' }).click();
  await expect(sessions.getByRole('rowheader')).toHaveCount(2);
  await expect(page.getByRole('radio', { name: 'Other days' })).toBeChecked();
});

test('a profile has the history and the rate, and a Section Head sees the own Section', async ({
  page,
  system,
}) => {
  const { aaron, program } = await threeSundays(page, system);
  await page.request.delete('/api/session');
  await signInAs(page, 'section_head', 'Youth');
  await page.goto('/reports/attendance');
  await expect(page.getByText(/about the people of Youth/)).toBeVisible();
  await expect(page.getByLabel('Section', { exact: true })).toHaveCount(0);
  await page.getByLabel('Program', { exact: true }).selectOption(program);
  await page.getByRole('link', { name: aaron.name }).click();
  // The report has the same fields and fact, so wait until it has gone.
  await expect(page.getByRole('heading', { name: aaron.name, level: 1 })).toBeVisible();

  // The report was about this month, and so is the history.
  const fact = (name: string) =>
    page.locator('dl > div').filter({ has: page.getByText(name, { exact: true }) });
  await expect(fact('Attendance rate')).toContainText('0%');
  await page.getByLabel('Month', { exact: true }).selectOption('The whole year');
  await page.getByRole('button', { name: 'Show this period' }).click();
  await expect(fact('Attendance rate')).toContainText('33%');
  await expect(fact('Absent in a row')).toContainText('2');
  const history = page.getByRole('table', { name: 'Sessions' });
  await expect(history.getByRole('row').nth(1)).toContainText('Absent');
  await expect(history.getByRole('row').nth(3)).toContainText('Present');
  await expect(page.getByText(/belonged to your Section/)).toBeVisible();
  await expectAccessible(page);
});

test('the report is in Amharic too', async ({ page, system }) => {
  const { aaron, program } = await threeSundays(page, system);
  await page.goto('/reports/attendance');
  await openMenu(page);
  await page.getByRole('radio', { name: amharicPreferences.languageName }).click();
  await expect(page.getByRole('heading', { name: amharic.title, level: 1 })).toBeVisible();
  await page.getByLabel(amharicAttendance.fields.programId, { exact: true }).selectOption(program);
  const people = page.getByRole('table', { name: amharicReports.names.attendance_people });
  await expect(people.getByRole('row').filter({ hasText: aaron.name })).toContainText(
    amharic.history.never,
  );
  await expect(page.getByText(amharic.rate.explanation)).toBeVisible();
  await expectAccessible(page);
  const { file } = await save(
    page,
    amharicReports.save.as
      .replace('{{report}}', amharic.save.people)
      .replace('{{format}}', amharicReports.formats.pdf),
  );
  const [text] = await readPages(file);
  expect(text).toContain(amharicCalendar.ethiopian.months['5']);
  expect(text).toContain(aaron.name);
});
