import amharicPreferences from '../packages/shared/locales/am/preferences.json' with { type: 'json' };
import amharic from '../packages/shared/locales/am/settings.json' with { type: 'json' };
import {
  ADMINISTRATOR,
  expect,
  expectAccessible,
  openMenu,
  type Page,
  signIn,
  test,
  uniqueName,
} from './support/test.ts';

// The tests of a worker share one school, so each leaves the settings as it found them.

async function open(page: Page, name: string): Promise<void> {
  await (await openMenu(page)).getByRole('link', { name, exact: true }).click();
  await expect(page.getByRole('heading', { name, level: 1 })).toBeVisible();
}

test('a System Administrator plans new ages for the Sections and withdraws them', async ({
  page,
  system,
}) => {
  await system.setClock('2026-12-20T09:00:00Z');
  await signIn(page);
  await open(page, 'Sections');
  const sections = page.getByRole('table', { name: 'Sections' });
  await expect(sections.getByRole('row', { name: /Youth/ })).toContainText('19 to 30');
  await expect(sections.getByRole('row', { name: /Adults/ })).toContainText('31 and over');
  await expectAccessible(page);

  const save = page.getByRole('button', { name: 'Save the ages' });
  await save.click();
  const firstDay = page.getByRole('group', { name: 'First day', exact: true });
  await expect(firstDay.getByLabel('Day')).toBeFocused();
  // 10 January 2027.
  await firstDay.getByLabel('Day').fill('2');
  await firstDay.getByLabel('Month').selectOption('5 – Tir');
  await firstDay.getByLabel('Year').fill('2019');
  const oldestYouth = page.getByRole('group', { name: 'Youth' }).getByLabel('Oldest age');
  await oldestYouth.fill('thirty');
  await save.click();
  await expect(oldestYouth).toBeFocused();
  await oldestYouth.fill('35');
  await save.click();
  await expect(page.getByRole('alert')).toContainText('Two Sections have the same age');
  await expectAccessible(page);

  await page.getByRole('group', { name: 'Adults' }).getByLabel('Youngest age').fill('36');
  await save.click();

  await expect(page.getByRole('status')).toHaveText('The new ages are saved.');
  const planned = page.getByRole('table', { name: 'Ages by first day' });
  await expect(planned.getByRole('row', { name: /2 Tir 2019 E\.C\./ })).toContainText('19 to 35');
  await expect(planned.getByRole('row', { name: /applies today/ })).toContainText('19 to 30');
  await expect(sections.getByRole('row', { name: /Youth/ })).toContainText('19 to 30');

  await page.getByRole('button', { name: 'Withdraw the ages from 2 Tir 2019 E.C.' }).click();
  await expect(page.getByRole('status')).toHaveText('The planned ages are withdrawn.');
  await expect(planned.getByRole('row')).toHaveCount(2);
});

test('the letter of a Section can be changed, but not to one that is taken', async ({ page }) => {
  await signIn(page);
  await open(page, 'Sections');
  const change = page.getByRole('button', { name: 'Change Juniors' });
  const letter = page.getByRole('textbox', { name: 'Letter' });

  await change.click();
  await expect(page.getByLabel('Name', { exact: true })).toBeFocused();
  await letter.fill('a');
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page.getByRole('alert')).toContainText('Another Section has this letter');
  await letter.fill('k');
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page.getByRole('status')).toHaveText('The change is saved.');
  await expect(page.getByRole('row', { name: /Juniors K/ })).toBeVisible();

  await change.click();
  await letter.fill('J');
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page.getByRole('row', { name: /Juniors J/ })).toBeVisible();
});

test('a unit is added to the organization, and ends', async ({ page, system }) => {
  await system.setClock('2026-12-20T09:00:00Z');
  const name = uniqueName('Library');
  await signIn(page);
  await open(page, 'Organization');
  const tree = page.getByRole('navigation', { name: 'Units' });
  await tree.getByRole('button', { name: 'Executive Board' }).click();
  await expect(page.getByRole('heading', { name: 'Executive Board' })).toBeFocused();
  await expectAccessible(page);

  await page.getByRole('button', { name: 'Add a unit below this one' }).click();
  await expect(page.getByLabel('Belongs to')).toContainText('Executive Board');
  await page.getByRole('button', { name: 'Add the unit' }).click();
  await expect(page.getByLabel('Name', { exact: true })).toBeFocused();
  await page.getByLabel('Name', { exact: true }).fill(name);
  await page.getByLabel('Type').selectOption('Department');
  await page.getByRole('button', { name: 'Add the unit' }).click();

  await expect(page.getByRole('status')).toHaveText('Unit added.');
  await expect(tree.getByRole('button', { name, exact: true })).toHaveAttribute(
    'aria-current',
    'true',
  );
  const lastDay = page.getByRole('group', { name: 'Last day' });
  await lastDay.getByLabel('Day').fill('10');
  await lastDay.getByLabel('Month').selectOption('4 – Tahsas');
  await lastDay.getByLabel('Year').fill('2019');
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page.getByRole('status')).toHaveText('The change is saved.');
  await expect(tree.getByRole('button', { name: `${name} (not active)` })).toBeVisible();
});

test('a list item is added, renamed and retired, and an Auditor sees who did it', async ({
  page,
  browser,
  baseURL,
  system,
}) => {
  // Later than the other tests of the worker, so that the newest entry in the log is of this one.
  await system.setClock('2026-12-21T09:00:00Z');
  const [first, second] = [uniqueName('Weaver'), uniqueName('Tailor')];
  await signIn(page);
  await open(page, 'Lists');
  const table = page.getByRole('table', { name: 'Occupations' });
  await expect(table.getByRole('row', { name: /Engineer Offered/ })).toBeVisible();
  await expectAccessible(page);

  await page.getByLabel('Name', { exact: true }).fill(first);
  await page.getByRole('button', { name: 'Add the item' }).click();
  await expect(page.getByRole('status')).toHaveText('Item added.');
  await page.getByRole('button', { name: `Rename ${first}` }).click();
  await expect(page.getByLabel('Name', { exact: true })).toBeFocused();
  await page.getByLabel('Name', { exact: true }).fill('engineer');
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page.getByRole('alert')).toContainText('This name is taken');
  await page.getByLabel('Name', { exact: true }).fill(second);
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page.getByRole('status')).toHaveText('The change is saved.');
  await page.getByRole('button', { name: `Retire ${second}` }).click();
  await expect(page.getByRole('status')).toHaveText('The item is retired.');
  await expect(table.getByRole('row', { name: new RegExp(`${second} Retired`) })).toBeVisible();
  // Now with a retired item, which has a button of its own.
  await expectAccessible(page);

  await page.getByRole('button', { name: 'Termination reasons' }).click();
  await expect(page.getByRole('row', { name: /^Death/ })).toContainText('A rule depends on it');

  const auditor = { username: uniqueName('sara'), password: 'made-up-passphrase' };
  const { request } = page;
  const created = await request.post('/api/users', { data: auditor });
  const { id } = (await created.json()) as { id: string };
  const { items } = (await (await request.get('/api/sections')).json()) as {
    items: { id: string; name: string }[];
  };
  const sectionId = items.find((section) => section.name === 'Youth')!.id;
  await request.post(`/api/users/${id}/grants`, { data: { role: 'auditor' } });
  await request.post(`/api/users/${id}/grants`, { data: { role: 'section_head', sectionId } });
  const context = await browser.newContext({ baseURL: baseURL! });
  const theirs = await context.newPage();
  await signIn(theirs, auditor);
  await open(theirs, 'Setting history');
  const [retired, renamed, added] = [1, 2, 3].map((row) => theirs.getByRole('row').nth(row));
  await expect(retired!).toContainText(`List item changed${second}`);
  await expect(retired!).toContainText('Retired: No → Yes');
  await expect(renamed!).toContainText(ADMINISTRATOR.username);
  await expect(renamed!).toContainText(`Name: ${first} → ${second}`);
  await expect(added!).toContainText('List: Occupations');
  await expectAccessible(theirs);
  await expect((await openMenu(theirs)).getByRole('link', { name: 'Lists' })).toHaveCount(0);
  // The audit log names the Section too, although it stores only the id.
  await theirs.goto(`/audit?action=identity.role_granted&recordId=${id}`);
  await theirs.getByRole('row').nth(1).getByRole('link').click();
  await expect(theirs.getByRole('complementary').getByRole('row', { name: /^Section/ })).toHaveText(
    'SectionEmptyYouth',
  );
  await theirs.goto('/admin/lists');
  await expect(theirs.getByRole('heading', { name: 'No access' })).toBeVisible();
  await context.close();
});

test('the thresholds are changed within their limits', async ({ page }) => {
  await signIn(page);
  await open(page, 'Settings');
  const lateness = page.getByLabel('Minutes after the start before someone is Late');
  await expect(lateness).toHaveValue('15');
  await expectAccessible(page);

  await lateness.fill('1000');
  await page.getByRole('button', { name: 'Save' }).click();
  await expect(lateness).toBeFocused();
  await expect(lateness).toHaveAccessibleDescription(/A whole number from 0 to 180/);
  for (const minutes of ['20', '15']) {
    await lateness.fill(minutes);
    await page.getByRole('button', { name: 'Save' }).click();
    await expect(page.getByRole('status')).toHaveText('The change is saved.');
  }
  await page.reload();
  await expect(lateness).toHaveValue('15');

  // It says before saving whom a new number concerns, and no longer that it unlocks anything.
  const locking = page.getByLabel('Days after which a Session locks');
  await expect(locking).toHaveAccessibleDescription(
    'A whole number from 1 to 90. A new number applies only to Sessions that are closed from then on.',
  );
  await locking.fill('30');
  await expect(page.getByText(/unlock|corrected again/)).toHaveCount(0);
});

test('names that the school began with are shown in Amharic', async ({ page, system }) => {
  await system.setClock('2026-12-20T09:00:00Z');
  await signIn(page);
  const { request } = page;
  const user = { username: uniqueName('hana'), password: 'made-up-passphrase' };
  const created = await request.post('/api/users', { data: user });
  const { id } = (await created.json()) as { id: string };
  // With an end, so that the first administrator stays the last one without.
  await request.post(`/api/users/${id}/grants`, {
    data: { role: 'system_administrator', endsOn: '2027-01-31' },
  });
  await request.delete('/api/session');
  await signIn(page, user);
  await openMenu(page);
  await page.getByRole('radio', { name: amharicPreferences.languageName }).click();
  // Leaving the page before the choice is saved would cancel it.
  await expect(page.locator('html')).toHaveAttribute('lang', 'am');

  await page.goto('/admin/sections');
  await expect(
    page.getByRole('table', { name: amharic.sectionsPage.title }).getByRole('row'),
  ).toContainText(['', ...Object.values(amharic.sections)]);
  await page.goto('/admin/organization');
  await expect(
    page.getByRole('button', { name: amharic.units.executive_board, exact: true }),
  ).toBeVisible();
  await page.goto('/admin/lists');
  await expect(
    page.getByRole('row', { name: new RegExp(amharic.items.occupations.farmer) }),
  ).toBeVisible();
});
