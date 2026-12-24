import amharicHome from '../packages/shared/locales/am/home.json' with { type: 'json' };
import amharicIdentity from '../packages/shared/locales/am/identity.json' with { type: 'json' };
import amharic from '../packages/shared/locales/am/preferences.json' with { type: 'json' };
import { ADMINISTRATOR, expect, expectAccessible, openMenu, signIn, test } from './support/test.ts';

const amharicWelcome = amharicHome.welcome.replace('{{username}}', ADMINISTRATOR.username);

// The tests of a worker share the administrator, so each leaves the choices as it found them.
test.afterEach(async ({ request }) => {
  await request.post('/api/session', { data: ADMINISTRATOR });
  const reset = await request.patch('/api/preferences', {
    data: { language: 'en', calendar: 'ethiopian' },
  });
  expect(reset.ok()).toBe(true);
});

test('a user switches to Amharic, and it is still Amharic on another device', async ({
  page,
  browser,
  baseURL,
}) => {
  await signIn(page);
  await expect(page.getByRole('heading', { name: 'Welcome, almaz' })).toBeVisible();

  await openMenu(page);
  await page.getByRole('radio', { name: amharic.languageName }).click();

  await expect(page.getByRole('heading', { name: amharicWelcome })).toBeVisible();
  await expect(page.locator('html')).toHaveAttribute('lang', 'am');
  await expectAccessible(page);

  const other = await browser.newContext({ baseURL: baseURL! });
  const otherPage = await other.newPage();
  await signIn(otherPage);
  await expect(otherPage.getByRole('heading', { name: amharicWelcome })).toBeVisible();
  await other.close();
});

test('dates follow the chosen calendar at once, in both languages', async ({ page, system }) => {
  await system.setClock('2026-12-20T09:00:00Z');
  await signIn(page);
  const main = page.getByRole('main');
  await expect(main).toContainText('Today: 11 Tahsas 2019 E.C.');

  await openMenu(page);
  await page.getByRole('radio', { name: 'Gregorian' }).click();
  await expect(main).toContainText('Today: 20 December 2026 G.C.');

  await page.reload();
  await expect(main).toContainText('Today: 20 December 2026 G.C.');

  await openMenu(page);
  await page.getByRole('radio', { name: amharic.languageName }).click();
  await expect(main).toContainText(/20.*2026/);
  await page.getByRole('radio', { name: amharic.calendars.ethiopian }).click();
  await expect(main).toContainText(/11.*2019/);
});

test('a language chosen while signing in is kept, also for the next time', async ({ page }) => {
  await page.goto('/login');
  await page.getByRole('radio', { name: amharic.languageName }).click();
  await expect(page.getByRole('heading', { name: amharicIdentity.signIn.title })).toBeVisible();
  await expectAccessible(page);

  await page.getByLabel(amharicIdentity.signIn.username).fill(ADMINISTRATOR.username);
  await page.getByLabel(amharicIdentity.signIn.password).fill(ADMINISTRATOR.password);
  await page.keyboard.press('Enter');
  await expect(page.getByRole('heading', { name: amharicWelcome })).toBeVisible();
  await page.reload();
  await expect(page.getByRole('heading', { name: amharicWelcome })).toBeVisible();

  await page.request.delete('/api/session');
  await page.reload();
  await expect(page.getByRole('heading', { name: amharicIdentity.signIn.title })).toBeVisible();
});

test('a choice that could not be saved is not applied, and says so', async ({ page }) => {
  await signIn(page);
  await page.route('**/api/preferences', (route) => route.abort());

  await openMenu(page);
  await page.getByRole('radio', { name: 'Gregorian' }).click();

  await expect(page.getByRole('alert')).toHaveText('Your choice was not saved. Try again.');
  await expect(page.getByRole('radio', { name: 'Ethiopian' })).toBeChecked();
  await expect(page.getByRole('main')).toContainText('E.C.');
});
