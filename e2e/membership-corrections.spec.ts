import amharic from '../packages/shared/locales/am/membership.json' with { type: 'json' };
import amharicPreferences from '../packages/shared/locales/am/preferences.json' with { type: 'json' };
import { fillEssentials, uniquePerson } from './support/people.ts';
import { expect, expectAccessible, openMenu, signIn, test } from './support/test.ts';
import { signInAs, signInAsHrHead } from './support/users.ts';

test.beforeEach(({ system }) => system.setClock('2026-12-20T09:00:00Z'));

test('an HR Head puts right a Form and a paper ID that were copied wrongly', async ({ page }) => {
  await signIn(page);
  await signInAs(page, 'hr_officer');
  await page.goto('/members/new');
  await page.getByLabel('Form', { exact: true }).selectOption('Honorary Form');
  await fillEssentials(page, uniquePerson('Yonas'), '1990');
  await page.getByLabel('Reference of the decision').fill('MC/12/2019');
  await page.getByLabel('Old paper ID').fill('A/17');
  await page.getByRole('button', { name: 'Register', exact: true }).click();
  await expect(page.getByRole('status').first()).toHaveText(/^The Member is registered/);
  const profile = `${new URL(page.url()).pathname}/membership`;
  await page.goto(profile);
  await expect(page.getByText('Correct the Membership')).toHaveCount(0);

  await signInAsHrHead(page);
  await page.goto(profile);
  const main = page.getByRole('main');
  const what = page.getByLabel('What was wrong', { exact: true });
  const open = () => page.getByText('Correct the Membership', { exact: true }).click();
  const submit = page.getByRole('button', { name: 'Correct it' });
  const reason = page.getByLabel('Reason', { exact: true });
  const history = page.getByRole('table', { name: 'Corrections' });

  await open();
  await submit.click();
  await expect(what).toBeFocused();
  // They never had another Category, so there is no change to take back.
  await expect(what.getByRole('option')).toHaveCount(4);
  await what.selectOption('A Form: its type, its proof or a reference');
  await expect(page.getByLabel('Reference of the decision')).toHaveValue('MC/12/2019');
  await page.getByLabel('What it really is').selectOption('Permanent Form');
  await page.getByLabel('The person has signed the believer declaration').check();
  await submit.click();
  await expect(page.getByLabel('The person has accepted the bylaws')).toBeFocused();
  await page.getByLabel('The person has accepted the bylaws').check();
  await reason.fill('The pile of Honorary Forms was mixed up');
  await expectAccessible(page);
  await submit.click();

  await expect(page.getByRole('status').filter({ hasText: 'corrected' })).toHaveText(
    'The Membership is corrected.',
  );
  await expect(main).toContainText('Regular, since 11 Tahsas 2019 E.C.');
  await expect(page.getByRole('table', { name: 'Filed Forms' })).toContainText(
    'Completion not verified',
  );
  await expect(history).toContainText('Category: Honorary → Regular');
  await expect(history).toContainText('The pile of Honorary Forms was mixed up');

  await open();
  await what.selectOption('The old paper ID');
  await expect(page.getByLabel('Old paper ID')).toHaveValue('A/17');
  await page.getByLabel('Old paper ID').fill('A/71');
  await reason.fill('Two digits were swapped');
  await submit.click();
  await expect(history).toContainText('Old paper ID: A/17 → A/71');

  await open();
  await what.selectOption('The day of joining, or since when Regular');
  const joined = page.getByRole('group', { name: 'Joined on' });
  await joined.getByLabel('Year').fill('2015');
  await reason.fill('The Form is of 2015');
  await submit.click();
  await page.getByRole('button', { name: 'Correct it all the same' }).click();
  await expect(main).toContainText('Regular, since 11 Tahsas 2015 E.C.');
  await expectAccessible(page);

  await openMenu(page);
  await page.getByRole('radio', { name: amharicPreferences.languageName }).click();
  await expect(main).toContainText(amharic.corrections.title);
  await expect(main).toContainText(amharic.corrections.recorded);
  await expectAccessible(page);
});

test('the day of joining takes "Regular since" with it, and the page tells the years before it saves', async ({
  page,
}) => {
  await signInAs(page, 'records_officer');
  await page.goto('/members/new');
  await page.getByLabel('Form', { exact: true }).selectOption('Permanent Form');
  await fillEssentials(page, uniquePerson('Yonas'), '1960');
  await page.getByLabel('I have seen proof that Year 2 is completed').check();
  await page.getByLabel('The person has signed the believer declaration').check();
  await page.getByLabel('The person has accepted the bylaws').check();
  await page.getByRole('group', { name: 'Date on the paper' }).getByLabel('Year').fill('1998');
  await page.getByRole('button', { name: 'Register', exact: true }).click();
  await expect(page.getByRole('status').first()).toHaveText(/^The Member is registered/);
  const profile = `${new URL(page.url()).pathname}/membership`;
  await signInAsHrHead(page);
  await page.goto(profile);
  const main = page.getByRole('main');
  const joined = page.getByRole('group', { name: 'Joined on' });
  const regular = page.getByRole('group', { name: 'Regular since' });
  const fromTheStart = page.getByLabel('Regular from the first day');
  const years = page.getByRole('heading', { name: 'The years as a Regular Member change' });
  const confirm = page.getByRole('button', { name: 'Correct it all the same' });
  const correctYear = async (year: string) => {
    await page.getByText('Correct the Membership', { exact: true }).click();
    await page
      .getByLabel('What was wrong', { exact: true })
      .selectOption('The day of joining, or since when Regular');
    await joined.getByLabel('Year').fill(year);
    await page.getByLabel('Reason', { exact: true }).fill('Compared with the paper');
  };
  const submit = page.getByRole('button', { name: 'Correct it', exact: true });

  // Earlier.
  await correctYear('1996');
  await expect(fromTheStart).toBeChecked();
  await expect(regular).toHaveCount(0);
  await submit.click();
  await expect(years).toBeFocused();
  await expect(main).toContainText('21 now, and 23 after this correction');
  await expectAccessible(page);
  // What was typed since then is asked about anew.
  await joined.getByLabel('Year').fill('1995');
  await confirm.click();
  await expect(main).toContainText('21 now, and 24 after this correction');
  await expect(main).toContainText('Regular, since 11 Tahsas 1998 E.C.');
  await confirm.click();
  await expect(main).toContainText('Regular, since 11 Tahsas 1995 E.C.');

  // Later.
  await correctYear('2000');
  await submit.click();
  await expect(main).toContainText('24 now, and 19 after this correction');
  await confirm.click();
  await expect(main).toContainText('Regular, since 11 Tahsas 2000 E.C.');

  // They were a Candidate first after all, and Regular on the day that is on record.
  await correctYear('1999');
  await fromTheStart.uncheck();
  await expect(regular.getByLabel('Year')).toHaveValue('2000');
  await submit.click();
  await expect(page.getByRole('table', { name: 'Filed Forms' })).toContainText('Temporary Form');
  await expect(main).toContainText('Regular, since 11 Tahsas 2000 E.C.');
  await expect(years).toHaveCount(0);
});
