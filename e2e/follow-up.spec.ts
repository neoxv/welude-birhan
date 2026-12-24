import amharic from '../packages/shared/locales/am/followUp.json' with { type: 'json' };
import amharicMembership from '../packages/shared/locales/am/membership.json' with { type: 'json' };
import amharicPreferences from '../packages/shared/locales/am/preferences.json' with { type: 'json' };
import { fillEssentials, fillGuardian, uniquePerson } from './support/people.ts';
import { expect, expectAccessible, openMenu, type Page, test } from './support/test.ts';
import { signInAs } from './support/users.ts';

const NOW = '2026-12-20T09:00:00Z';
test.beforeEach(({ system }) => system.setClock(NOW));
// The other tests of a worker share its clock.
test.afterEach(({ system }) => system.setClock(NOW));

const register = (page: Page) =>
  page.getByRole('button', { name: 'Register', exact: true }).click();
const fullNameOf = (names: ReturnType<typeof uniquePerson>) => Object.values(names).join(' ');

test('a Records Officer follows up a Child whose birth date is approximate', async ({
  page,
  system,
}) => {
  const child = uniquePerson('Abeba');
  await signInAs(page, 'records_officer');
  await page.goto('/members/new');
  await page.getByLabel('Form', { exact: true }).selectOption('Child Form');
  await fillEssentials(page, child, '2001');
  await fillGuardian(page, uniquePerson('Sara'));
  await register(page);
  await expect(page.getByRole('status')).toContainText('The Member is registered.');

  // Born in 2001 E.C., so perhaps 18 since the first day of 2019.
  await page.goto('/');
  const review = page.getByRole('region', { name: 'Birth date to review' });
  await expect(review.getByRole('link', { name: fullNameOf(child) })).toBeVisible();
  await expect(page.getByRole('region', { name: 'Turned 18' })).toBeVisible();
  await expect(page.getByRole('region', { name: 'Probation ending' })).toHaveCount(0);
  await expectAccessible(page);
  await review.getByRole('link', { name: /^Open the list/ }).click();
  const row = page.getByRole('row', { name: fullNameOf(child) });
  await expect(row).toContainText('May be 18 already');
  await expect(row).toContainText('Find out the birth date');
  await expect(row.getByRole('button')).toHaveCount(0);

  await system.setClock('2027-09-12T09:00:00Z');
  await page.reload();
  await expect(row).toContainText('Certainly 18');
  await expectAccessible(page);
  await row.getByRole('button', { name: `Make a Candidate: ${fullNameOf(child)}` }).click();
  await expect(page.getByText(`${fullNameOf(child)} is a Candidate now`)).toBeVisible();
  await expect(row).toHaveCount(0);
  await expect(page.locator('[role=status]:focus')).toHaveCount(1);

  await page.getByRole('navigation', { name: 'Lists' }).getByText('Turned 18').click();
  await expect(row).toContainText('5 Pagume 2019 E.C. at the latest');
  await openMenu(page);
  await page.getByRole('radio', { name: amharicPreferences.languageName }).click();
  await expect(page.getByRole('heading', { name: amharic.turned18.title })).toBeVisible();
  await expectAccessible(page);
  await row.getByRole('link').click();
  await expect(page.getByRole('heading', { name: fullNameOf(child) })).toBeVisible();
  await page.goto(`${page.url()}/membership`);
  await expect(
    page.getByRole('cell', { name: amharicMembership.timeline.turned18, exact: true }),
  ).toBeVisible();
});

test('HR sees whose Probation is over and whose Section does not fit', async ({ page, system }) => {
  const transferred = uniquePerson('Abel');
  await signInAs(page, 'hr_officer');
  await page.goto('/members/new');
  await page.getByLabel('Form', { exact: true }).selectOption('Temporary Form');
  await page
    .getByLabel('Reason for the Temporary Form')
    .selectOption('Comes from another Sunday school');
  await page.getByLabel('Former Sunday school').fill('Example Sunday School');
  await page.getByLabel('Reference of the transfer letter').fill('AD/17/2019');
  await fillEssentials(page, transferred, '1990');
  // Someone of 28 years, among the Adults.
  await page.getByLabel('Section', { exact: true }).selectOption('Adults');
  await register(page);
  await expect(page.getByRole('status')).toContainText('The Member is registered.');

  // Probation ends on 19 March.
  await system.setClock('2027-03-20T09:00:00Z');
  await page.goto('/');
  const probations = page.getByRole('region', { name: 'Probation ending' });
  await expect(probations.getByRole('row', { name: fullNameOf(transferred) })).toContainText(
    '10 Megabit 2019 E.C. (overdue)',
  );
  await (await openMenu(page)).getByRole('link', { name: 'Follow-up lists' }).click();
  const row = page.getByRole('row', { name: fullNameOf(transferred) });
  await expect(row).toContainText('Needs a Permanent Form');
  await expectAccessible(page);
  await page.goto('/follow-up/sections');
  await expect(page.getByRole('heading', { name: 'Page not found' })).toBeVisible();

  await page.context().clearCookies();
  await signInAs(page, 'hr_head', 'Adults');
  const misplaced = page.getByRole('region', { name: 'Section does not fit' });
  await expect(misplaced.getByRole('row', { name: fullNameOf(transferred) })).toContainText(
    'Youth',
  );
  await misplaced.getByRole('link', { name: /^Open the list/ }).click();
  await expect(page.getByText('You see only the people of: Adults.')).toBeVisible();
  await expect(row).toContainText(/Adults\s*Youth/);
  await expectAccessible(page);
  await row.getByRole('link').click();
  await expect(page.getByRole('heading', { name: fullNameOf(transferred) })).toBeVisible();
});

test('a Regular Member who turns out to be 15 is on a list for both who can correct it', async ({
  page,
}) => {
  const yonas = uniquePerson('Yonas');
  await signInAs(page, 'records_officer');
  const birthDate = (date: string) => ({ birthDate: { date, precision: 'day' } });
  const registered = await page.request.post('/api/members', {
    data: {
      ...yonas,
      personal: { gender: 'male', ...birthDate('2007-09-12') },
      contact: { phones: ['0911 23 45 67'] },
      family: { guardian: { relative: { kind: 'new', ...uniquePerson('Sara') } } },
      form: {
        ...{ type: 'permanent', completionVerified: true },
        ...{ believerDeclared: true, bylawsAccepted: true },
      },
    },
  });
  const details = `/api/people/${(await registered.json()).id}/details`;
  const { version } = await (await page.request.get(details)).json();
  const change = { version, reason: 'The paper says so', changes: birthDate('2011-10-01') };
  const saved = await page.request.patch(details, { data: { ...change, ageConfirmed: true } });
  expect(saved.status()).toBe(204);

  for (const role of ['records_officer', 'hr_officer'] as const) {
    await page.context().clearCookies();
    await signInAs(page, role);
    await page.goto('/');
    const unlike = page.getByRole('region', { name: 'Age does not fit the Category' });
    await expect(unlike).toBeVisible();
    await page.goto('/follow-up/ages');
    const row = page.getByRole('row', { name: fullNameOf(yonas) });
    await expect(row).toContainText('Regular');
    await expect(row).toContainText('Youth');
    await expectAccessible(page);
    await row.getByRole('link').click();
    await expect(page.getByRole('heading', { name: fullNameOf(yonas) })).toBeVisible();
  }
});

test('the home page of whoever acts on no list has none', async ({ page }) => {
  await signInAs(page, 'section_head', 'Children');
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
  await expect(page.getByRole('heading', { level: 2, name: /Turned|Probation|fit/ })).toHaveCount(
    0,
  );
  await expect((await openMenu(page)).getByRole('link', { name: 'Follow-up lists' })).toHaveCount(
    0,
  );
});
