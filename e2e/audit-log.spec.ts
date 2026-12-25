import amharic from '../packages/shared/locales/am/audit.json' with { type: 'json' };
import amharicIdentity from '../packages/shared/locales/am/identity.json' with { type: 'json' };
import amharicPreferences from '../packages/shared/locales/am/preferences.json' with { type: 'json' };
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

/** Makes an Auditor through the API, and gives the page to them. */
async function signInAsAuditor(page: Page): Promise<string> {
  const username = uniqueName('sara');
  const password = 'made-up-passphrase';
  const { request } = page;
  const send = async (path: string, data: object) => {
    const response = await request.post(path, { data });
    expect(response.ok()).toBe(true);
    return (await response.json()) as { id: string };
  };
  await send('/api/session', ADMINISTRATOR);
  const { id } = await send('/api/users', { username, password });
  await send(`/api/users/${id}/grants`, { role: 'auditor', endsOn: '2027-01-31' });
  await request.delete('/api/session');
  await signIn(page, { username, password });
  return username;
}

test('an Auditor finds a change, opens it and sees what changed in their calendar', async ({
  page,
  system,
}) => {
  await system.setClock('2026-12-20T21:30:00Z');
  const username = await signInAsAuditor(page);
  await (await openMenu(page)).getByRole('link', { name: 'Audit log' }).click();
  await expect(page.getByRole('heading', { name: 'Audit log' })).toBeVisible();
  const filters = page.getByRole('form', { name: 'Filters' });
  // Not simply in the newest rows: other tests of this worker may have been at a later time.
  await filters.getByLabel('User').selectOption(username);
  await filters.getByRole('button', { name: 'Search' }).click();
  await expect(
    page.getByRole('row', { name: new RegExp(username) }).filter({ hasText: 'Signed in' }),
  ).toBeVisible();
  await expectAccessible(page);

  await filters.getByLabel('User').selectOption('almaz');
  await filters.getByLabel('Action').selectOption('Role granted');
  const from = filters.getByRole('group', { name: 'From' });
  await from.getByLabel('Day').fill('12');
  await filters.getByRole('button', { name: 'Search' }).click();
  await expect(from.getByLabel('Day')).toBeFocused();
  // After midnight in Addis Ababa, so 21 December, which is 12 Tahsas.
  await from.getByLabel('Month').selectOption('4 – Tahsas');
  await from.getByLabel('Year').fill('2019');
  await filters.getByRole('button', { name: 'Search' }).click();

  await expect(page.getByRole('row', { name: /Signed in/ })).toHaveCount(0);
  const row = page.getByRole('row', { name: new RegExp(username) });
  await expect(row).toContainText('almaz');
  await row.getByRole('link', { name: '12 Tahsas 2019 E.C., 00:30' }).click();

  const entry = page.getByRole('complementary', { name: 'The open entry' });
  await expect(entry.getByRole('heading', { name: 'Role granted' })).toBeFocused();
  await expect(entry.getByRole('row', { name: /^Role/ })).toHaveText(/Empty.*Auditor/);
  await expect(entry.getByRole('row', { name: /^Last day/ })).toHaveText(/23 Tir 2019 E.C./);
  await expectAccessible(page);

  await entry.getByRole('link', { name: 'Everything about this record' }).click();
  await page
    .getByRole('row', { name: /User added/ })
    .getByRole('link')
    .click();
  await expect(entry.getByRole('row', { name: /^Username/ })).toContainText(username);
  await expect(entry.getByRole('row', { name: /^Password/ })).toContainText('not kept in the log');
  await page.goBack();
  await expect(entry.getByRole('heading', { name: 'Role granted' })).toBeVisible();

  await openMenu(page);
  await page.getByRole('radio', { name: 'Gregorian' }).click();
  await expect(entry).toContainText('21 December 2026 G.C., 00:30');
  await expect(entry).toContainText('31 January 2027 G.C.');

  await openMenu(page);
  await page.getByRole('radio', { name: amharicPreferences.languageName }).click();
  await expect(page.getByRole('heading', { name: amharic.title })).toBeVisible();
  await expect(
    page.getByRole('row', { name: new RegExp(amharicIdentity.audit.account_created) }),
  ).toBeVisible();
  await expectAccessible(page);
});

test('older entries follow on further pages, and a search can find nothing', async ({ page }) => {
  const username = await signInAsAuditor(page);
  await Promise.all(
    Array.from({ length: 51 }, () =>
      page.request.post('/api/session', { data: { username: 'nobody', password: 'wrong' } }),
    ),
  );
  await page.goto('/audit?action=identity.sign_in_failed');
  await expect(page.getByLabel('Action')).toHaveValue('identity.sign_in_failed');
  await expect(page.getByRole('status')).toHaveText('50 entries, and older ones follow');

  await page.getByRole('link', { name: 'Older entries' }).click();
  await expect(page.getByRole('status')).not.toHaveText('Loading…');
  await expect(page.getByRole('link', { name: 'Newest entries' })).toBeVisible();
  await page.getByRole('link', { name: 'Newest entries' }).click();
  await expect(page.getByRole('status')).toHaveText('50 entries, and older ones follow');

  // Of a year far ahead, as other tests register Members of this one.
  await page.getByLabel('Person').fill('C990001');
  await page.getByRole('button', { name: 'Search' }).click();
  await expect(page.getByRole('alert')).toContainText('Nobody has this Member Number.');

  await page.getByLabel('Person').fill('b0000000-0000-4000-8000-000000000001');
  await page.getByRole('button', { name: 'Search' }).click();
  await expect(page.getByRole('status')).toContainText('No entries match');
  await expectAccessible(page);

  // Searching again shows what has happened since.
  await page.goto('/audit?action=preferences.changed');
  const changes = page.getByRole('row', { name: new RegExp(`${username} Language or calendar`) });
  await expect(page.getByRole('status')).not.toHaveText('Loading…');
  await expect(changes).toHaveCount(0);
  await page.request.patch('/api/preferences', { data: { calendar: 'gregorian' } });
  await page.getByRole('button', { name: 'Search' }).click();
  await expect(changes).toHaveCount(1);

  await page.getByRole('link', { name: 'Clear the filters' }).click();
  await expect(page.getByLabel('Person')).toHaveValue('');
  await expect(page.getByRole('table', { name: 'Audit log' })).toBeVisible();
});

test('a search for what has not happened yet stays when it is repeated', async ({ page }) => {
  await signInAsAuditor(page);
  // As in a new school, where the log has nothing of the kind.
  await page.route('**/api/audit-log/filters', (route) =>
    route.fulfill({ json: { users: [], actions: ['identity.signed_in'], recordTypes: [] } }),
  );
  await page.goto('/audit?action=cards.code_cancelled');
  await expect(page.getByLabel('Action')).toHaveValue('cards.code_cancelled');

  await page.getByRole('button', { name: 'Search' }).click();

  await expect(page).toHaveURL(/action=cards\.code_cancelled/);
  await expect(page.getByLabel('Action')).toHaveValue('cards.code_cancelled');
});
