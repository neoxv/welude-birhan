import {
  expect,
  expectAccessible,
  openMenu,
  signIn,
  test,
  uniqueName,
  type Page,
} from './support/test.ts';

async function addUser(page: Page, username: string, password: string): Promise<void> {
  await (await openMenu(page)).getByRole('link', { name: 'Users' }).click();
  await expect(page.getByRole('heading', { name: 'Users' })).toBeVisible();
  await page.getByRole('link', { name: 'Add a user' }).click();
  await page.getByLabel('Username').fill(username);
  await page.getByLabel('First password').fill(password);
  await page.getByRole('button', { name: 'Add the user' }).click();
  await expect(page.getByRole('heading', { name: username })).toBeVisible();
}

test('a System Administrator adds a user, grants a role and takes it away again', async ({
  page,
  system,
}) => {
  await system.setClock('2026-12-20T09:00:00Z');
  const username = uniqueName('bekele');
  await signIn(page);
  await addUser(page, username, 'made-up-passphrase');
  await expect(page.getByRole('main')).toContainText('This user has no role yet');
  await expectAccessible(page);

  await page.getByRole('button', { name: 'Grant the role' }).click();
  await expect(page.getByLabel('Role')).toBeFocused();
  await expect(page.getByLabel('Role')).toHaveAccessibleDescription('Choose a role');
  await page.getByLabel('Role').selectOption('Auditor');
  await expect(page.getByLabel('Section')).toBeHidden();
  const lastDay = page.getByRole('group', { name: 'Last day' });
  await lastDay.getByLabel('Day').fill('31');
  await lastDay.getByLabel('Day').press('Enter');
  await expect(lastDay.getByLabel('Day')).toHaveAccessibleDescription(
    'Fill in every part of the date, using digits.',
  );
  await expect(page.getByRole('status')).toBeEmpty();
  // The user reads and types Ethiopian dates: this is 31 January 2027.
  await lastDay.getByLabel('Day').fill('23');
  await lastDay.getByLabel('Month').selectOption('5 – Tir');
  await lastDay.getByLabel('Year').fill('2019');
  await page.getByRole('button', { name: 'Grant the role' }).click();

  await expect(page.getByRole('status')).toHaveText('Role granted. The user must sign in again.');
  const roles = page.getByRole('table', { name: 'Roles' });
  const granted = roles.getByRole('row', { name: /Auditor.*Whole school/ });
  await expect(granted).toContainText('11 Tahsas 2019 E.C. to 23 Tir 2019 E.C.');
  await expect(lastDay.getByLabel('Day')).toHaveValue('');
  await expectAccessible(page);

  await page.getByRole('link', { name: 'All users' }).click();
  const row = page.getByRole('row', { name: new RegExp(username) });
  await expect(row).toContainText('Auditor');
  await expectAccessible(page);

  await row.getByRole('link', { name: username }).click();
  await page.getByRole('button', { name: 'Withdraw the role Auditor' }).click();
  await expect(page.getByRole('status')).toHaveText('Role withdrawn. The user must sign in again.');
  await expect(page.getByRole('main')).toContainText('This user has no role yet');

  await page.getByRole('button', { name: 'Deactivate' }).click();
  await expect(page.getByRole('status')).toHaveText('The user can no longer sign in.');
  await page.getByRole('button', { name: 'Activate again' }).click();
  await expect(page.getByRole('status')).toHaveText('The user can sign in again.');
});

test('a Section is asked for only where the role can have one', async ({ page }) => {
  await signIn(page);
  await addUser(page, uniqueName('hana'), 'made-up-passphrase');

  await page.getByLabel('Role').selectOption('Section Head');
  await page.getByRole('button', { name: 'Grant the role' }).click();
  await expect(page.getByRole('alert')).toHaveText('A Section Head needs a Section.');

  await page.getByLabel('Section').selectOption('Youth');
  await page.getByRole('button', { name: 'Grant the role' }).click();
  await expect(page.getByRole('row', { name: /Section Head.*Youth/ })).toBeVisible();
  await page.getByLabel('Role', { exact: true }).selectOption('HR Officer');
  const section = page.getByLabel('Section', { exact: true });
  await expect(section).toHaveValue('');
  await expect(section.locator('option')).toHaveText([
    ...['Whole school', 'Children', 'Juniors', 'Intermediates', 'Youth', 'Adults'],
  ]);
});

test('a refused change is explained and changes nothing', async ({ page }) => {
  const username = uniqueName('chaltu');
  await signIn(page);
  await addUser(page, username, 'made-up-passphrase');
  await page.getByRole('link', { name: 'All users' }).click();

  await page.getByRole('link', { name: 'Add a user' }).click();
  await page.getByLabel('Username').fill(username);
  await page.getByLabel('First password').fill('too-short');
  await page.getByRole('button', { name: 'Add the user' }).click();
  await expect(page.getByLabel('First password')).toHaveAccessibleDescription(
    'Use at least 12 characters',
  );
  await page.getByLabel('First password').fill('made-up-passphrase');
  await page.getByRole('button', { name: 'Add the user' }).click();
  await expect(page.getByRole('alert')).toHaveText('This username is taken. Choose another.');
  await expectAccessible(page);

  await page.getByRole('link', { name: 'All users' }).click();
  await page.getByRole('link', { name: 'almaz', exact: true }).click();
  await page.getByRole('button', { name: 'Deactivate' }).click();
  await expect(page.getByRole('alert')).toContainText('at least one System Administrator');
});

test('menus show only what the user can open, and other pages say whom to ask', async ({
  page,
  browser,
}) => {
  const username = uniqueName('dawit');
  await signIn(page);
  await addUser(page, username, 'made-up-passphrase');

  const context = await browser.newContext({ baseURL: new URL(page.url()).origin });
  const theirs = await context.newPage();
  await signIn(theirs, { username, password: 'made-up-passphrase' });
  await expect(theirs.getByRole('main')).toContainText('You have no role yet');
  const menu = await openMenu(theirs);
  await expect(menu.getByRole('listitem')).toHaveText(['Home']);
  await expect(menu).not.toContainText('Administration');

  await theirs.goto('/admin/users');

  await expect(theirs.getByRole('heading', { name: 'No access' })).toBeVisible();
  await expect(theirs.getByRole('main')).toContainText('ask a System Administrator');
  await expectAccessible(theirs);
  await theirs.getByRole('main').getByRole('link', { name: 'Go to the home page' }).click();
  await expect(theirs.getByRole('heading', { name: `Welcome, ${username}` })).toBeVisible();
  await context.close();
});

test('a page for the whole school is not offered to someone with access to one Section', async ({
  page,
}) => {
  // No role that opens the pages about users can be limited to a Section, so the answer is changed.
  await page.route('**/api/session', async (route) => {
    const response = await route.fetch();
    const session = await response.json();
    for (const grant of session.user?.grants ?? []) {
      grant.sectionId = '6f0c1f0e-3f0a-4a53-9d0b-0d6c3f1f0004';
    }
    await route.fulfill({ response, json: session });
  });
  await signIn(page);
  await expect(page.getByRole('heading', { name: /^Welcome/ })).toBeVisible();

  // The register has something for one Section as well; the pages of the administration do not.
  await expect((await openMenu(page)).getByRole('listitem')).toHaveText([
    'Home',
    'Register of people',
  ]);
  await page.goto('/admin/users');

  await expect(page.getByRole('heading', { name: 'No access' })).toBeVisible();
});
