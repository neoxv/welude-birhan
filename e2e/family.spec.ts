import amharic from '../packages/shared/locales/am/family.json' with { type: 'json' };
import amharicPreferences from '../packages/shared/locales/am/preferences.json' with { type: 'json' };
import { fillEssentials, fillGuardian, uniquePerson } from './support/people.ts';
import { expect, expectAccessible, openMenu, type Page, test } from './support/test.ts';
import { signInAs } from './support/users.ts';

const submit = (page: Page) => page.getByRole('button', { name: 'Register', exact: true }).click();

test('siblings share a guardian, whose phone is enough and whose consent can follow', async ({
  page,
  system,
}) => {
  await system.setClock('2026-12-20T09:00:00Z');
  const [hana, abel, sara] = [uniquePerson('Hana'), uniquePerson('Abel'), uniquePerson('Sara')];
  const nameOfSara = `Sara ${sara.fatherName} Bekele`;
  await signInAs(page, 'records_officer');
  await page.goto('/members/new');
  await fillEssentials(page, hana, '2008', '');
  await fillGuardian(page, sara);
  await submit(page);
  // Neither has a phone yet.
  await expect(page.getByLabel('Phone', { exact: true })).toBeFocused();
  await page.getByLabel('Their phone').fill('0933 00 00 01');
  await submit(page);
  await expect(page.getByRole('status')).toHaveText('The Learner is registered.');
  await expect(page.getByRole('main')).toContainText(/Incomplete Still missing: consent of the/);

  await page.goto('/members/new');
  await fillEssentials(page, abel, '2006', '');
  await page.getByText('Already on record').click();
  await submit(page);
  const search = page.getByLabel('Find by name');
  await expect(search).toBeFocused();
  await expect(search).toHaveAccessibleDescription(/Choose one of the people found/);
  await search.fill('Nobody at all');
  await search.press('Enter');
  await expect(page.getByText('Nobody with this name is on record.')).toBeVisible();
  await search.fill(`sara ${sara.fatherName}`);
  await page.getByRole('button', { name: 'Search' }).click();
  await page.getByRole('radio', { name: new RegExp(nameOfSara) }).check();
  await expect(page.getByRole('group', { name: 'People found' })).toContainText('+251933000001');
  await expectAccessible(page);
  await page.getByLabel('Relationship').selectOption('Parent');
  await page.getByLabel('How it was given').selectOption('On paper');
  await submit(page);
  // Consent that was given was given on some day.
  await expect(page.getByRole('group', { name: 'Given on' }).getByLabel('Day')).toBeFocused();
  const givenOn = page.getByRole('group', { name: 'Given on' });
  await givenOn.getByLabel('Day').fill('10');
  await givenOn.getByLabel('Month').selectOption('4 – Tahsas');
  await givenOn.getByLabel('Year').fill('2019');
  await submit(page);
  await expect(page.getByRole('status')).toHaveText('The Learner is registered.');
  await expect(page.getByRole('main')).toContainText('Still missing: baptismal name');

  await page.getByRole('link', { name: 'Family' }).click();
  const family = page.getByRole('table', { name: 'Family members' });
  await expect(family.getByRole('row', { name: new RegExp(nameOfSara) })).toContainText(
    /Parent \(Primary guardian\).*\+251933000001/,
  );
  await expect(page.getByRole('table', { name: 'Consent' })).toContainText(
    /Sara.*10 Tahsas 2019.*On paper/,
  );
  await expectAccessible(page);
  await page.getByRole('link', { name: nameOfSara }).click();
  await page.getByRole('link', { name: 'Family' }).click();
  const dependants = page.getByRole('table', { name: 'Responsible for' });
  await expect(dependants).toContainText(abel.fatherName);
  await expect(dependants).toContainText(hana.fatherName);
  await expectAccessible(page);
});

test('an officer changes a family and records consent', async ({ page, system }) => {
  await system.setClock('2026-12-20T09:00:00Z');
  const hana = uniquePerson('Hana');
  await signInAs(page, 'hr_officer');
  await page.goto('/members/new');
  await fillEssentials(page, hana, '2008');
  await fillGuardian(page, uniquePerson('Sara'));
  await submit(page);
  await page.getByRole('link', { name: 'Family' }).click();
  const profile = new URL(page.url()).pathname;
  const status = page.getByRole('region', { name: 'Family' }).getByRole('status');
  const family = page.getByRole('table', { name: 'Family members' });

  await page.getByRole('button', { name: /^Remove Sara/ }).click();
  await expect(page.getByRole('alert')).toHaveText('Someone under 18 needs a primary guardian.');

  await page.getByText('Add a family member').click();
  await page.getByRole('button', { name: 'Add', exact: true }).click();
  await expect(page.getByLabel('Their given name')).toBeFocused();
  await expectAccessible(page);
  await fillGuardian(page, uniquePerson('Yonas'), '0944 00 00 01');
  await page.getByLabel('Relationship').selectOption('Parent');
  await page.getByLabel('Is the primary guardian').check();
  await page.getByRole('button', { name: 'Add', exact: true }).click();
  await expect(status).toHaveText('The family member is added.');
  await expect(page.getByRole('alert')).toHaveCount(0);
  await expect(family.getByRole('row', { name: /Yonas/ })).toContainText('Primary guardian');

  await page.getByRole('button', { name: /^Make primary guardian: Sara/ }).click();
  await expect(status).toHaveText('The primary guardian is changed.');
  await expect(family.getByRole('row', { name: /Sara/ })).toContainText('Primary guardian');
  await page.getByRole('button', { name: /^Remove Yonas/ }).click();
  await expect(status).toHaveText('The family member is removed.');
  await expect(family.getByRole('row', { name: /Yonas/ })).toHaveCount(0);

  await page.getByText('Record consent').click();
  await page.getByLabel('Given by').selectOption({ index: 1 });
  await page.getByLabel('How it was given').selectOption('By phone');
  const givenOn = page.getByRole('group', { name: 'Given on' });
  await givenOn.getByLabel('Day').fill('11');
  await givenOn.getByLabel('Month').selectOption('4 – Tahsas');
  await givenOn.getByLabel('Year').fill('2019');
  await page.getByRole('button', { name: 'Record', exact: true }).click();
  await expect(status).toHaveText('The consent is recorded.');
  await expect(page.getByRole('main')).not.toContainText('consent of the guardian');
  await page.context().clearCookies();

  // A Section Head sees how to reach the guardian, but has no way to their profile or to change it.
  await signInAs(page, 'section_head', 'Children');
  await page.goto('/members');
  await expect(page.getByRole('row', { name: new RegExp(hana.fatherName) })).toContainText(
    'Incomplete',
  );
  await page.goto(profile);
  await expect(family).toContainText('Sara');
  await expect(family.getByRole('link', { name: /Sara/ })).toHaveCount(0);
  await expect(page.getByRole('button', { name: /Remove/ })).toHaveCount(0);
  await expect(page.getByText('Add a family member')).toHaveCount(0);
  await expectAccessible(page);
  await openMenu(page);
  await page.getByRole('radio', { name: amharicPreferences.languageName }).click();
  await expect(page.getByRole('heading', { name: amharic.relatives })).toBeVisible();
  await expect(page.getByRole('main')).toContainText(amharic.methods.phone);
});
