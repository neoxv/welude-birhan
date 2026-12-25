import { makeSchool, type School } from './support/school.ts';
import { ADMINISTRATOR, expect, expectAccessible, signIn, test as base } from './support/test.ts';

/** What helps a user to find their way: the home page, the tabs, and tables that keep their rows. */
const test = base.extend<object, { school: School }>({
  school: [
    async ({ playwright, system }, use) => {
      const request = await playwright.request.newContext({ baseURL: system.url });
      await use(await makeSchool(request));
      await request.dispose();
    },
    { scope: 'worker' },
  ],
});

test('the home page offers what the roles of the user allow, and nothing else', async ({
  page,
  school,
}) => {
  await signIn(page, school.users.attendance_operator);
  const offered = page.getByRole('region', { name: 'What would you like to do?' });

  await expect(offered.getByRole('link')).toHaveText(['Take attendance']);
  await expectAccessible(page);

  // The link lies over the whole card, so pressing the sentence follows it as well.
  await offered.getByText('scan cards').click({ force: true });
  await expect(page.getByRole('heading', { name: 'Sessions', level: 1 })).toBeVisible();
});

test('the open tab is in sight on a narrow screen', async ({ page, school }) => {
  await page.setViewportSize({ width: 390, height: 800 });
  await signIn(page, school.users.hr_officer);
  await page.goto(`/members/${school.child}/history`);

  const tab = page.getByRole('link', { name: 'Change history' });
  await expect(tab).toHaveAttribute('aria-current', 'page');
  await expect(tab).toBeInViewport({ ratio: 1 });
  expect(await page.evaluate(() => window.scrollY)).toBe(0);
});

test('each Section is counted once although the names come late', async ({ page, school }) => {
  await signIn(page, school.users.auditor);
  await page.route('**/api/sections', async (route) => {
    await new Promise((resolve) => setTimeout(resolve, 1_000));
    await route.continue();
  });
  await page.goto('/reports/school');

  // A phone may scroll the table, but shows the same rows.
  const names = page.getByRole('table', { name: 'By Section' }).locator('tbody th');
  await expect(names.filter({ hasText: 'Children' })).toHaveCount(1);
  const shown = await names.allTextContents();
  expect(shown).not.toContain('');
  expect(new Set(shown).size).toBe(shown.length);
  expect(shown.at(-1)).toBe('Total');
});

test('a user can look at the password that they type', async ({ page }) => {
  await page.goto('/login');
  const password = page.getByLabel('Password');
  await password.fill(ADMINISTRATOR.password);
  await expect(password).toHaveAttribute('type', 'password');

  await page.getByLabel('Show what I type').check();

  await expect(password).toHaveAttribute('type', 'text');
  await expect(password).toHaveValue(ADMINISTRATOR.password);
});
