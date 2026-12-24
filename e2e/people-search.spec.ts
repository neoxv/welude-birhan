import amharic from '../packages/shared/locales/am/people.json' with { type: 'json' };
import amharicPreferences from '../packages/shared/locales/am/preferences.json' with { type: 'json' };
import { fillEssentials, fillGuardian, type Names, uniquePerson } from './support/people.ts';
import {
  ADMINISTRATOR,
  expect,
  expectAccessible,
  openMenu,
  type Page,
  signIn,
  test,
} from './support/test.ts';
import { signInAs } from './support/users.ts';

/** Registers an adult through the API, with the rights of whoever is signed in. */
async function register(page: Page, person: Names, more: object = {}): Promise<string> {
  const answer = await page.request.post('/api/people', {
    data: {
      ...person,
      personal: { gender: 'male', birthDate: { date: '1990-01-01', precision: 'day' } },
      contact: { phones: ['0911 23 45 67'] },
      ...more,
    },
  });
  expect(answer.status()).toBe(201);
  return (await answer.json()).id;
}
const search = (page: Page) => page.getByRole('searchbox', { name: 'Search' });
const people = (page: Page) =>
  page.getByRole('table', { name: 'Register of people' }).getByRole('rowheader');

test('someone is found and opened with the keyboard alone, and the search stays in the address', async ({
  page,
  system,
}) => {
  await system.setClock('2026-12-20T09:00:00Z');
  await signInAs(page, 'records_officer');
  const { fatherName, grandfatherName } = uniquePerson('Haile');
  const family = { fatherName, grandfatherName };
  const haile = await register(page, { givenName: 'Haile', ...family });
  await register(page, { givenName: 'Tewodros', ...family });
  const addresses: string[] = [];
  page.on('request', (request) => addresses.push(request.url()));

  await page.goto('/members');
  await search(page).focus();
  await page.keyboard.type(`${fatherName} hayle`);
  await page.keyboard.press('Enter');
  await expect(people(page)).toHaveText([`Haile ${fatherName} Bekele`]);
  await expect(page.getByRole('status')).toHaveText('1 person');
  await expect(search(page)).toBeFocused();
  await expectAccessible(page);

  await page.keyboard.press(`ControlOrMeta+a`);
  await page.keyboard.type(fatherName);
  await page.keyboard.press('Enter');
  await expect(people(page)).toHaveCount(2);
  await page.keyboard.press('ArrowDown');
  await expect(page.getByRole('link', { name: /^Haile/ })).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await expect(page.getByRole('link', { name: /^Tewodros/ })).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('ArrowUp');
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(new RegExp(`/members/${haile}$`));

  await page.goBack();
  await expect(search(page)).toHaveValue(fatherName);
  await expect(people(page)).toHaveCount(2);
  await page.reload();
  await expect(search(page)).toHaveValue(fatherName);
  await expect(people(page)).toHaveCount(2);
  // The browser keeps the name to itself: no address that was asked for has it.
  expect(
    addresses.filter((address) => new URL(address).href.split('#')[0]!.includes(fatherName)),
  ).toEqual([]);

  // The way past the menu does not take the search away.
  await page.getByRole('link', { name: 'Skip to the content' }).press('Enter');
  await expect(page.getByRole('main')).toBeFocused();
  await expect(people(page)).toHaveCount(2);
});

test('filters are combined, shown and removed one by one', async ({ page, system }) => {
  await system.setClock('2026-12-20T09:00:00Z');
  await signInAs(page, 'hr_officer');
  const { fatherName, grandfatherName } = uniquePerson('Haile');
  const family = { fatherName, grandfatherName };
  await register(page, { givenName: 'Haile', ...family });
  await register(
    page,
    { givenName: 'Marta', ...family },
    { personal: { gender: 'female', birthDate: { date: '1970-01-01', precision: 'year' } } },
  );
  await page.goto(`/members#text=${fatherName}`);
  await expect(people(page)).toHaveCount(2);

  await page.getByText('Filters', { exact: true }).click();
  await page.getByLabel('Section', { exact: true }).selectOption('Adults');
  await page.getByLabel('Age from').fill('50');
  await page.getByLabel('Age to').fill('40');
  await page.getByRole('button', { name: 'Show these people' }).click();
  await expect(page.getByLabel('Age to')).toBeFocused();
  await expect(page.getByLabel('Age to')).toHaveAccessibleDescription(/the higher age second/);
  await page.getByLabel('Age to').fill('');
  await expect(page.getByRole('main')).toContainText('its estimate counts');
  await expectAccessible(page);
  await page.getByRole('button', { name: 'Show these people' }).click();
  await expect(people(page)).toHaveText([`Marta ${fatherName} Bekele`]);
  await expect(page.getByText('Filters (2 in use)')).toBeVisible();
  await expect(page).toHaveURL(/minAge=50/);

  const active = page.getByRole('list', { name: 'Filters in use' });
  await expect(active).toContainText('Section: Adults');
  await active.getByRole('link', { name: 'Remove the filter Age from: 50' }).click();
  await expect(people(page)).toHaveCount(2);
  await expect(page.getByRole('status')).toBeFocused();
  await expect(page.getByLabel('Age from')).toHaveValue('');
  await expect(page.getByLabel('Section', { exact: true })).not.toHaveValue('');

  await page.getByLabel('Learner or Member').selectOption('Member');
  await page.getByRole('button', { name: 'Search', exact: true }).click();
  await expect(page.getByRole('status')).toContainText('Nobody was found');
  await page.goBack();
  await expect(people(page)).toHaveCount(2);
  await page.getByRole('link', { name: 'Clear the search' }).click();
  await expect(search(page)).toHaveValue('');
  await expect(page).toHaveURL(/\/members$/);
});

test('the list fits the screen, also of a phone', async ({ page, system }) => {
  await system.setClock('2026-12-20T09:00:00Z');
  await signInAs(page, 'records_officer');
  const person = uniquePerson('Haile');
  await register(page, person);
  await page.goto(`/members#text=${person.fatherName}`);
  const row = page.getByRole('row', { name: new RegExp(person.fatherName) });
  await expect(row).toContainText('Adults');
  await expect(row).toContainText('Learner');
  const list = page.getByRole('group', { name: 'Register of people' });
  const tooWide = await list.evaluate(
    (element) =>
      element.scrollWidth > element.clientWidth ||
      document.documentElement.scrollWidth > document.documentElement.clientWidth,
  );
  expect(tooWide).toBe(false);
  await page.getByText('Filters', { exact: true }).click();
  await expectAccessible(page);
});

test('whoever signs in next does not see whom the last user searched for', async ({
  page,
  system,
}) => {
  await system.setClock('2026-12-20T09:00:00Z');
  await signInAs(page, 'records_officer');
  const person = uniquePerson('Haile');
  await register(page, person);
  await page.goto(`/members?kind=learner#text=${person.fatherName}`);
  await expect(people(page)).toHaveCount(1);

  await page.context().clearCookies();
  await search(page).fill(`Haile ${person.fatherName}`);
  await search(page).press('Enter');
  await expect(page.getByRole('heading', { name: 'Sign in' })).toBeVisible();
  await page.getByLabel('Username').fill(ADMINISTRATOR.username);
  await page.getByLabel('Password').fill(ADMINISTRATOR.password);
  await page.getByRole('button', { name: 'Sign in' }).click();

  await expect(page).toHaveURL(/\/members\?kind=learner$/);
  await expect(search(page)).toHaveValue('');
});

test('nobody is offered a filter that they may not use', async ({ page, system }) => {
  await system.setClock('2026-12-20T09:00:00Z');
  await signIn(page);
  await page.goto('/members');
  await expect(search(page)).toHaveAccessibleDescription(/old paper ID\.$/);
  await page.getByText('Filters', { exact: true }).click();
  await expect(page.getByLabel('Status')).toBeVisible();
  await expect(page.getByLabel('Age from')).toHaveCount(0);
  await expect(page.getByLabel('Gender')).toHaveCount(0);
  await page.context().clearCookies();

  await signInAs(page, 'section_head', 'Children');
  await page.goto('/members');
  await expect(search(page)).toHaveAccessibleDescription(/or a phone\.$/);
  await page.getByText('Filters', { exact: true }).click();
  await expect(page.getByLabel('Gender')).toBeVisible();
  await expect(page.getByLabel('Section', { exact: true })).toHaveCount(0);
});

test('the search speaks Amharic', async ({ page, system }) => {
  await system.setClock('2026-12-20T09:00:00Z');
  await signInAs(page, 'records_officer');
  await page.goto('/members?gender=male&minAge=30');
  await openMenu(page);
  await page.getByRole('radio', { name: amharicPreferences.languageName }).click();
  await expect(page.getByRole('searchbox', { name: amharic.search.text })).toBeVisible();
  await expect(page.getByRole('list', { name: amharic.search.active })).toContainText(
    amharic.genders.male,
  );
  await expectAccessible(page);
});

test('a guardian is registered on the record that is there', async ({ page, system }) => {
  await system.setClock('2026-12-20T09:00:00Z');
  await signInAs(page, 'records_officer');
  const [hana, sara] = [uniquePerson('Hana'), uniquePerson('Sara')];
  const [abel, marta] = [uniquePerson('Abel'), uniquePerson('Marta')];
  const submit = () => page.getByRole('button', { name: 'Register', exact: true }).click();
  const guardianOf = async (child: Names, guardian: Names) => {
    await page.goto('/members/new');
    await fillEssentials(page, child, '2008');
    await fillGuardian(page, guardian, '0933 00 00 01');
    await submit();
    await expect(page.getByRole('status')).toHaveText('The Learner is registered.');
    await page.getByRole('link', { name: 'Family' }).click();
    await page.getByRole('link', { name: new RegExp(guardian.fatherName) }).click();
    await expect(
      page.getByRole('heading', { name: new RegExp(guardian.fatherName) }),
    ).toBeVisible();
    return new URL(page.url()).pathname;
  };

  // From her profile.
  const profile = await guardianOf(hana, sara);
  await page.getByRole('link', { name: 'Register this person' }).click();
  await expect(page.getByRole('main')).toContainText(`Sara ${sara.fatherName} Bekele`);
  await expect(page.getByLabel('Given name', { exact: true })).toHaveCount(0);
  await expectAccessible(page);
  await page.getByLabel('Gender').selectOption('Female');
  const birth = page.getByRole('group', { name: 'Birth date' });
  await birth.getByLabel('How much is known').selectOption('Year only');
  await birth.getByLabel('Year').fill('1975');
  await submit();
  await expect(page).toHaveURL(new RegExp(`${profile}$`));
  await expect(page.getByRole('main')).toContainText('Learner');
  await expect(page.getByRole('link', { name: 'Register this person' })).toHaveCount(0);

  // From the question about duplicates, with everything that was typed.
  const other = await guardianOf(abel, marta);
  await page.goto('/members/new');
  await fillEssentials(page, { ...marta, givenName: 'Martha' }, '1975', '0944 00 00 02');
  await submit();
  await expect(page.getByRole('main')).toContainText('registers them on the record that is there');
  await page.getByRole('button', { name: /^Same person as Marta/ }).click();
  await expect(page).toHaveURL(new RegExp(`${other}$`));
  await expect(page.getByRole('status')).toHaveText('The Learner is registered.');
  await page.getByRole('link', { name: 'Contact' }).click();
  await expect(page.getByRole('main')).toContainText('+251933000001');
  await expect(page.getByRole('main')).toContainText('+251944000002');
});
