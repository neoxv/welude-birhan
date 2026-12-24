import amharic from '../packages/shared/locales/am/duplicates.json' with { type: 'json' };
import amharicPreferences from '../packages/shared/locales/am/preferences.json' with { type: 'json' };
import { fillEssentials, fillGuardian, type Names, uniquePerson } from './support/people.ts';
import { expect, expectAccessible, openMenu, type Page, test } from './support/test.ts';
import { signInAs } from './support/users.ts';

const submit = (page: Page) => page.getByRole('button', { name: 'Register', exact: true }).click();
const registered = (page: Page) =>
  expect(page.getByRole('status')).toHaveText('The Learner is registered.');
const question = (page: Page, name: string) => page.getByRole('heading', { name });

/** Registers a child with a new guardian, and gives the address of the profile. */
async function registerChild(page: Page, child: Names, guardian: Names): Promise<string> {
  await page.goto('/members/new');
  await fillEssentials(page, child, '2008');
  await fillGuardian(page, guardian, '0933 00 00 01');
  await submit(page);
  await registered(page);
  return new URL(page.url()).pathname;
}

test('a child and a guardian who are on record already are not registered again', async ({
  page,
  system,
}) => {
  await system.setClock('2026-12-20T09:00:00Z');
  const [haile, sara] = [uniquePerson('Haile'), uniquePerson('Sara')];
  const nameOfHaile = `Haile ${haile.fatherName} Bekele`;
  await signInAs(page, 'records_officer');
  const profile = await registerChild(page, haile, sara);

  await page.goto('/members/new');
  await fillEssentials(page, { ...haile, givenName: 'Hayle' }, '2008', '');
  await fillGuardian(page, { ...sara, givenName: 'Sarah' }, '0933 00 00 01');
  await submit(page);

  // The question takes the place of the form, and shows both people side by side.
  await expect(question(page, 'Is this the same person?')).toBeFocused();
  await expect(page.getByRole('button', { name: 'Register', exact: true })).toBeHidden();
  const comparison = page.getByRole('table', { name: `Comparison with ${nameOfHaile}` });
  await expect(comparison.getByRole('row', { name: /^Given name/ })).toHaveText(/HayleHaile$/);
  await expect(comparison.getByRole('row', { name: /^Birth date/ })).toContainText('2008 E.C.');
  await expect(comparison.getByRole('row', { name: /^Primary guardian/ })).toContainText('Sarah');
  await expect(page.getByRole('main')).toContainText('The names sound the same');
  await expect(page.getByRole('main')).toContainText('A phone in common');
  await expectAccessible(page);

  // What was typed is still there.
  await page.getByRole('button', { name: 'Back to the form' }).click();
  await expect(page.getByLabel('Given name', { exact: true })).toHaveValue('Hayle');
  await expect(page.getByLabel('Given name', { exact: true })).toBeFocused();
  await submit(page);

  await page.getByRole('button', { name: `Same person as ${nameOfHaile}` }).click();
  await expect(page).toHaveURL(new RegExp(`${profile}$`));
  await expect(page.getByRole('heading', { name: nameOfHaile })).toBeVisible();

  // A brother with the same guardian, who is used instead of a new one.
  await page.goto('/members/new');
  await fillEssentials(page, { ...haile, givenName: 'Abel' }, '2006', '');
  await fillGuardian(page, sara, '0933 00 00 01');
  await submit(page);
  await expect(question(page, 'Is the guardian already on record?')).toBeFocused();
  await expectAccessible(page);
  await page.getByRole('button', { name: /^Same person as Sara/ }).click();
  await registered(page);
  await page.getByRole('link', { name: 'Family' }).click();
  await page.getByRole('link', { name: new RegExp(sara.fatherName) }).click();
  await page.getByRole('link', { name: 'Family' }).click();
  const dependants = page.getByRole('table', { name: 'Responsible for' });
  await expect(dependants).toContainText('Abel');
  await expect(dependants).toContainText('Haile');
});

test('people who are only alike are registered once each question is answered', async ({
  page,
  system,
}) => {
  await system.setClock('2026-12-20T09:00:00Z');
  const [hana, sara] = [uniquePerson('Hana'), uniquePerson('Sara')];
  await signInAs(page, 'hr_officer');
  const first = await registerChild(page, hana, sara);

  await page.goto('/members/new');
  await fillEssentials(page, hana, '2008');
  await fillGuardian(page, sara, '0933 00 00 01');
  await submit(page);
  await expect(question(page, 'Is this the same person?')).toBeVisible();
  await page.getByRole('button', { name: /^Not a duplicate of Hana/ }).click();
  await expect(question(page, 'Is the guardian already on record?')).toBeFocused();
  await openMenu(page);
  await page.getByRole('radio', { name: amharicPreferences.languageName }).click();
  await expect(question(page, amharic.titleGuardian)).toBeVisible();
  await expect(page.getByRole('main')).toContainText(amharic.reasons.same_names);
  await page.getByText(amharic.notDuplicate, { exact: true }).click();
  await expect(page).toHaveURL(/\/members\/[0-9a-f-]{36}$/);
  expect(new URL(page.url()).pathname).not.toBe(first);
});

test('someone who becomes alike while the question is open is asked about next', async ({
  page,
  browser,
  system,
}) => {
  await system.setClock('2026-12-20T09:00:00Z');
  const yonas = uniquePerson('Yonas');
  const register = async (on: Page, person: Names) => {
    await on.goto('/members/new');
    await fillEssentials(on, person, '1990');
    await submit(on);
  };
  await signInAs(page, 'records_officer');
  await register(page, yonas);
  await registered(page);
  await register(page, yonas);
  await expect(question(page, 'Is this the same person?')).toBeFocused();
  const notDuplicate = page.getByRole('button', { name: /^Not a duplicate of Yo/ });
  await expect(notDuplicate).toHaveCount(1);

  // Another officer registers someone, who is alike too.
  const other = await (await browser.newContext({ baseURL: system.url })).newPage();
  await signInAs(other, 'hr_officer');
  await register(other, { ...yonas, givenName: 'Yonnas' });
  await other.getByRole('button', { name: /^Not a duplicate of Yonas/ }).click();
  await registered(other);
  await other.context().close();

  await notDuplicate.click();
  await expect(notDuplicate).toHaveAccessibleName(/^Not a duplicate of Yonnas/);
  await expect(question(page, 'Is this the same person?')).toBeFocused();
  // What was decided stays so.
  await expect(page.getByText(/^Not a duplicate of Yonas .*\.$/)).toBeVisible();
  await notDuplicate.click();
  await registered(page);
});

test('a guardian with the names of the child is asked about', async ({ page, system }) => {
  await system.setClock('2026-12-20T09:00:00Z');
  const hana = uniquePerson('Hana');
  await signInAs(page, 'records_officer');
  await page.goto('/members/new');
  await fillEssentials(page, hana, '2008');
  await fillGuardian(page, hana, '0933 00 00 01');
  await submit(page);

  await expect(question(page, 'Are the new person and the guardian the same?')).toBeFocused();
  await expect(page.getByRole('main')).toContainText('The names sound the same');
  await expect(page.getByRole('columnheader', { name: 'Guardian' })).toBeVisible();
  await expectAccessible(page);
  // Nobody is their own guardian, so there is something to correct.
  await page.getByRole('button', { name: /^Same person as Hana/ }).click();
  await expect(page.getByLabel('Given name', { exact: true })).toBeFocused();
  await submit(page);
  await page.getByRole('button', { name: /^Not a duplicate of Hana/ }).click();
  await registered(page);
});

test('a family member who is added later is asked about too', async ({ page, system }) => {
  await system.setClock('2026-12-20T09:00:00Z');
  const [hana, sara] = [uniquePerson('Hana'), uniquePerson('Sara')];
  await signInAs(page, 'records_officer');
  await registerChild(page, hana, sara);

  await page.getByRole('link', { name: 'Family' }).click();
  await page.getByText('Add a family member').click();
  await fillGuardian(page, { ...sara, givenName: 'Sarah' });
  await page.getByLabel('Relationship').selectOption('Sibling');
  await page.getByRole('button', { name: 'Add', exact: true }).click();
  await expect(question(page, 'Is the family member already on record?')).toBeFocused();
  await expectAccessible(page);
  await page.getByRole('button', { name: 'Back to the form' }).click();
  await expect(page.getByLabel('Their given name')).toHaveValue('Sarah');
  await page.getByRole('button', { name: 'Add', exact: true }).click();
  await page.getByRole('button', { name: /^Not a duplicate of Sara/ }).click();
  const family = page.getByRole('table', { name: 'Family members' });
  await expect(family.getByRole('row', { name: /Sarah/ })).toContainText('Sibling');
});

test('a Form is filed once the question is answered, and a Member is shown as one', async ({
  page,
  system,
}) => {
  await system.setClock('2026-12-20T09:00:00Z');
  const hana = uniquePerson('Hana');
  await signInAs(page, 'records_officer');
  const fill = async () => {
    await page.goto('/members/new');
    await page.getByLabel('Form', { exact: true }).selectOption('Child Form');
    await fillEssentials(page, hana, '2008');
    await fillGuardian(page, uniquePerson('Sara'));
    await submit(page);
  };
  const isMember = () => expect(page.getByRole('status')).toHaveText(/The Member Number is C19/);
  await fill();
  await isMember();

  await fill();
  await expect(question(page, 'Is this the same person?')).toBeFocused();
  await expect(page.getByRole('row', { name: /^On record as/ })).toContainText(/Child, C19\d{4}/);
  await page.getByRole('button', { name: /^Not a duplicate of Hana/ }).click();
  await isMember();
});

test('an officer of one Section reads that only its people are compared', async ({
  page,
  system,
}) => {
  await system.setClock('2026-12-20T09:00:00Z');
  const note = 'You are asked only about people whom you may see.';
  await signInAs(page, 'records_officer', 'Children');
  await page.goto('/members/new');
  await expect(page.getByRole('main')).toContainText(note);
  await page.context().clearCookies();
  await signInAs(page, 'records_officer');
  await page.goto('/members/new');
  await expect(page.getByRole('button', { name: 'Register', exact: true })).toBeVisible();
  await expect(page.getByRole('main')).not.toContainText(note);
});
