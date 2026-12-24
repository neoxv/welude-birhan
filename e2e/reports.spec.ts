import { readFile } from 'node:fs/promises';
import { fullName } from '@wbssms/shared/people';
import { readCsv, readPages, readWorkbook } from '../apps/api/test/support/reports.ts';
import amharicMembership from '../packages/shared/locales/am/membership.json' with { type: 'json' };
import amharicPreferences from '../packages/shared/locales/am/preferences.json' with { type: 'json' };
import amharic from '../packages/shared/locales/am/reports.json' with { type: 'json' };
import { type Names, uniquePerson } from './support/people.ts';
import { expect, expectAccessible, openMenu, type Page, test } from './support/test.ts';
import { signInAs } from './support/users.ts';

/** Registers a Learner, with a request because the form has tests of its own. */
async function register(page: Page, names: Names): Promise<void> {
  const response = await page.request.post('/api/people', {
    data: {
      ...names,
      personal: { gender: 'male', birthDate: { date: '2000-09-12', precision: 'day' } },
      contact: { phones: ['0911234567'] },
    },
  });
  expect(response.status()).toBe(201);
}

/** Presses a button that makes a file, and gives the file and its name. */
async function save(page: Page, button: string) {
  const saving = page.waitForEvent('download');
  await page.getByRole('button', { name: button, exact: true }).click();
  const download = await saving;
  return { name: download.suggestedFilename(), file: await readFile(await download.path()) };
}

const listed = (page: Page) =>
  page.getByRole('table', { name: 'List of Members and Learners' }).getByRole('rowheader');

test('an officer finds people on a day, and saves the same ones as files', async ({
  page,
  system,
  isMobile,
}) => {
  await system.setClock('2026-12-20T09:00:00Z');
  await signInAs(page, 'records_officer');
  const { fatherName, ...others } = uniquePerson('Haile');
  const haile = { ...others, fatherName };
  const sara = { ...others, fatherName, givenName: 'Sara' };
  await register(page, haile);
  await register(page, sara);
  const addresses: string[] = [];
  page.on('request', (request) => addresses.push(request.url()));

  await page.goto('/');
  await (await openMenu(page)).getByRole('link', { name: 'Reports' }).click();
  await expectAccessible(page);
  await page.getByRole('link', { name: 'Members and Learners' }).click();
  await page.getByRole('searchbox', { name: 'Search' }).fill(fatherName);
  await page.keyboard.press('Enter');
  await expect(listed(page)).toHaveText([fullName(haile), fullName(sara)]);
  await expect(page.getByText('2 people', { exact: true })).toBeVisible();
  for (const name of ['Category', 'Status', 'Section', 'Gender']) {
    const table = page.getByRole('table', { name: `By ${name}` });
    await expect(table.getByRole('row').last()).toHaveText(/^Total0022$/);
    // On a phone, a wide table can be moved sideways.
    if (isMobile) continue;
    const hidden = await table.evaluate((element) => {
      const { scrollWidth, clientWidth } = element.parentElement!;
      return scrollWidth - clientWidth;
    });
    expect(hidden, name).toBe(0);
  }
  await expectAccessible(page);

  const excel = await save(page, 'The list as Excel');
  expect(excel.name).toBe('member-list-2026-12-20.xlsx');
  await expect(page.getByText('The file is among your downloads.')).toBeVisible();
  const [list] = await readWorkbook(excel.file);
  expect(list!.rows.slice(1).map(([name]) => name)).toEqual([fullName(haile), fullName(sara)]);
  expect(list!.rows[0]).not.toContain('Phone');

  await page.getByLabel('Add gender, birth date, age and phone to the list').check();
  const csv = await save(page, 'The list as CSV');
  expect(readCsv(csv.file)[1]).toContain('+251 91 123 4567');
  const pdf = await save(page, 'The summary as PDF');
  expect(pdf.name).toBe('member-summary-2026-12-20.pdf');
  expect((await readPages(pdf.file))[0]).toContain('Summary of Members and Learners');

  // They were not on record the day before. The search stays.
  const day = page.getByRole('group', { name: 'Day of the report' });
  await day.getByLabel('Day', { exact: true }).fill('10');
  await page.getByRole('button', { name: 'Show this day' }).click();
  await expect(page.getByText('Nobody was found.')).toBeVisible();
  await page.reload();
  await expect(day.getByLabel('Day', { exact: true })).toHaveValue('10');
  await expect(page.getByRole('searchbox', { name: 'Search' })).toHaveValue(fatherName);
  await day.getByLabel('Day', { exact: true }).fill('12');
  await page.getByRole('button', { name: 'Show this day' }).click();
  await expect(day.getByText('A report is about today or a day in the past.')).toBeVisible();
  await page.getByRole('link', { name: 'Show today' }).click();
  await expect(listed(page)).toHaveCount(2);

  // The browser keeps the name to itself: no address that was asked for has it.
  expect(addresses.filter((address) => address.split('#')[0]!.includes(fatherName))).toEqual([]);
});

test('an Auditor sees and saves totals, and no names', async ({ page, system }) => {
  await system.setClock('2026-12-20T09:00:00Z');
  await signInAs(page, 'records_officer');
  const person = uniquePerson('Haile');
  await register(page, person);
  await page.request.delete('/api/session');
  await signInAs(page, 'auditor');

  await (await openMenu(page)).getByRole('link', { name: 'Reports' }).click();
  await expect(page.getByRole('link', { name: 'Totals of the school' })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Members and Learners' })).toHaveCount(0);
  await page.getByRole('link', { name: 'Totals of the school' }).click();
  await expect(page.getByRole('table', { name: 'By Gender' })).toBeVisible();
  await expect(page.getByRole('searchbox')).toHaveCount(0);
  await expect(page.getByRole('button', { name: /CSV/ })).toHaveCount(0);
  await expect(page.getByText(person.fatherName)).toHaveCount(0);
  await expectAccessible(page);

  const { name, file } = await save(page, 'The summary as Excel');
  expect(name).toBe('school-totals-2026-12-20.xlsx');
  expect(JSON.stringify(await readWorkbook(file))).not.toContain(person.fatherName);

  await page.goto('/reports/members');
  await expect(page.getByRole('table')).toHaveCount(0);
});

test('the log tells an Auditor that a filter by Status was used, and not which', async ({
  page,
  system,
}) => {
  await system.setClock('2026-12-20T09:00:00Z');
  await signInAs(page, 'records_officer');
  const { user } = (await (await page.request.get('/api/session')).json()) as {
    user: { username: string };
  };
  const saved = await page.request.post('/api/reports/members/list/file', {
    data: { format: 'csv', search: { status: 'suspended' } },
  });
  expect(saved.ok()).toBe(true);
  await page.request.delete('/api/session');
  await signInAs(page, 'auditor');

  await page.goto('/audit?action=reports.exported');
  await page.getByRole('row').filter({ hasText: user.username }).getByRole('link').first().click();
  const entry = page.getByRole('complementary', { name: 'The open entry' });
  // The number of rows would tell how many people have the Status.
  for (const field of ['Status', 'Rows']) {
    const fact = entry.locator('dl > div').filter({ has: page.getByText(field, { exact: true }) });
    await expect(fact.locator('dd')).toHaveText('Not kept in the log');
  }
  await expect(entry.getByText(/Suspended|sensitive/)).toHaveCount(0);
});

test('a report and its file can be in Amharic', async ({ page, system }) => {
  await system.setClock('2026-12-20T09:00:00Z');
  await signInAs(page, 'records_officer');
  const person = uniquePerson('Haile');
  await register(page, person);
  await page.goto(`/reports/members#text=${person.fatherName}`);
  await openMenu(page);
  await page.getByRole('radio', { name: amharicPreferences.languageName }).click();
  await expect(page.getByRole('heading', { name: amharic.members.title })).toBeVisible();
  const list = page.getByRole('table', { name: amharic.names.member_list });
  await expect(list.getByRole('rowheader')).toHaveText([fullName(person)]);
  await expectAccessible(page);

  const button = amharic.save.as
    .replace('{{report}}', amharic.save.list)
    .replace('{{format}}', amharic.formats.pdf);
  const { file } = await save(page, button);
  const [text] = await readPages(file);
  expect(text).toContain(amharicMembership.fields.category);
  expect(text).toContain(fullName(person));
});
