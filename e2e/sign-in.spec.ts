import { ADMINISTRATOR, expect, expectAccessible, openMenu, signIn, test } from './support/test.ts';

test('a System Administrator signs in, sees the home page and signs out', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'Sign in' })).toBeVisible();
  await expectAccessible(page);

  await page.getByLabel('Username').fill(ADMINISTRATOR.username);
  await page.getByLabel('Password').fill(ADMINISTRATOR.password);
  await page.keyboard.press('Enter');

  await expect(page.getByRole('heading', { name: 'Welcome, almaz' })).toBeVisible();
  await expect(page.getByRole('main')).toContainText('System Administrator');
  await expect(page.getByRole('banner')).toContainText('Welude Birhan');
  // The logo has no role of its own, because the school's name stands beside it.
  await expect(page.getByRole('banner').locator('img')).toHaveJSProperty('naturalWidth', 640);
  await expectAccessible(page);

  await openMenu(page);
  await page.getByRole('button', { name: 'Sign out' }).click();

  await expect(page.getByRole('heading', { name: 'Sign in' })).toBeVisible();
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'Sign in' })).toBeVisible();
});

test('wrong details are explained without saying which one is wrong', async ({ page }) => {
  await page.goto('/login');
  for (const username of ['almaz', 'nobody']) {
    await page.getByLabel('Username').fill(username);
    await page.getByLabel('Password').fill('not-the-passphrase');
    await page.getByRole('button', { name: 'Sign in' }).click();

    await expect(page.getByRole('alert')).toHaveText(
      'The username or password is wrong, or the account is locked. After several failed attempts, only a System Administrator can unlock it.',
    );
    await expect(page.getByLabel('Password')).toBeFocused();
    await expect(page.getByLabel('Password')).toHaveValue('');
  }
  await expectAccessible(page);
});

test('empty fields are pointed out before anything is sent', async ({ page }) => {
  await page.goto('/login');
  await page.getByRole('button', { name: 'Sign in' }).click();

  await expect(page.getByLabel('Username')).toBeFocused();
  await expect(page.getByLabel('Username')).toHaveAccessibleDescription('Enter your username');
  await expect(page.getByLabel('Password')).toHaveAccessibleDescription('Enter your password');
});

test('someone sent to sign in returns to the page they asked for', async ({ page }) => {
  await page.goto('/no-such-page');
  await page.getByLabel('Username').fill(ADMINISTRATOR.username);
  await page.getByLabel('Password').fill(ADMINISTRATOR.password);
  await page.getByRole('button', { name: 'Sign in' }).click();

  await expect(page.getByRole('heading', { name: 'Page not found' })).toBeVisible();
  await page.getByRole('main').getByRole('link', { name: 'Go to the home page' }).click();
  await expect(page.getByRole('heading', { name: 'Welcome, almaz' })).toBeVisible();
});

test('a session that ended elsewhere leads back to signing in', async ({ page }) => {
  await signIn(page);
  await page.request.delete('/api/session');

  await page.reload();

  await expect(page.getByRole('heading', { name: 'Sign in' })).toBeVisible();
});

test('a server that cannot be reached is not mistaken for wrong details', async ({ page }) => {
  await page.goto('/login');
  await page.route('**/api/session', (route) => route.abort());
  await page.getByLabel('Username').fill(ADMINISTRATOR.username);
  await page.getByLabel('Password').fill(ADMINISTRATOR.password);
  await page.getByRole('button', { name: 'Sign in' }).click();

  await expect(page.getByRole('alert')).toContainText('The system cannot be reached');
});

test('the menu shows where the user is, and opens on a phone', async ({ page, isMobile }) => {
  await signIn(page);
  if (isMobile) await expect(page.getByRole('navigation')).toBeHidden();

  const menu = await openMenu(page);

  await expect(menu.getByRole('link', { name: 'Home' })).toHaveAttribute('aria-current', 'page');
  await expectAccessible(page);
});
