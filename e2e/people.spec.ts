import amharicPreferences from '../packages/shared/locales/am/preferences.json' with { type: 'json' };
import amharic from '../packages/shared/locales/am/people.json' with { type: 'json' };
import { fillEssentials, fillGuardian, uniquePerson } from './support/people.ts';
import {
  ADMINISTRATOR,
  expect,
  expectAccessible,
  openMenu,
  signIn,
  test,
  uniqueName,
} from './support/test.ts';
import { signInAs } from './support/users.ts';

test('a Records Officer registers a Learner with only the essential details', async ({
  page,
  system,
}) => {
  await system.setClock('2026-12-20T09:00:00Z');
  const person = uniquePerson('Hana');
  const name = `Hana ${person.fatherName} Bekele`;
  await signInAs(page, 'records_officer');
  await (await openMenu(page)).getByRole('link', { name: 'Register of people' }).click();
  await page.getByRole('link', { name: 'Register a person' }).click();
  await expect(page.getByRole('heading', { name: 'Register a person' })).toBeVisible();
  await expectAccessible(page);

  // Nothing is sent while something is missing, and the first gap gets the focus.
  await page.getByRole('button', { name: 'Register', exact: true }).click();
  await expect(page.getByLabel('Given name')).toBeFocused();
  await expect(page.getByLabel('Given name')).toHaveAccessibleDescription(
    'Enter the name in English letters',
  );
  await expect(page.getByLabel('Phone', { exact: true })).toHaveAccessibleDescription(
    /Enter a whole phone number/,
  );
  await expectAccessible(page);

  await fillEssentials(page, person, '2008');
  // 2008 E.C. is 11 years ago, and its estimated middle too.
  await expect(page.getByLabel('Section')).toHaveValue(/.+/);
  await expect(page.getByLabel('Section')).toHaveAccessibleDescription(
    /^Children fits the age, 10/,
  );
  // A child also needs a guardian, whose fields appear with the birth date.
  await page.getByRole('button', { name: 'Register', exact: true }).click();
  await expect(page.getByLabel('Their given name')).toBeFocused();
  await expectAccessible(page);
  await fillGuardian(page, uniquePerson('Sara'));
  await page.getByRole('button', { name: 'Register', exact: true }).click();

  await expect(page.getByRole('heading', { name })).toBeVisible();
  await expect(page.getByRole('status')).toHaveText('The Learner is registered.');
  const main = page.getByRole('main');
  await expect(main).toContainText('Learner');
  await expect(main).toContainText('No Member Number');
  await expect(main).toContainText('Children');
  await expect(main).toContainText('2008 E.C. (approximate)');
  await expectAccessible(page);
  await page.getByRole('link', { name: 'Contact' }).click();
  await expect(page.getByRole('link', { name: '+251911234567' })).toBeVisible();
  await expect(main).toContainText('Not recorded');
  await expectAccessible(page);

  await page.getByRole('link', { name: 'All people' }).click();
  await expect(page.getByRole('row', { name: new RegExp(person.fatherName) })).toContainText(
    /Children.*Learner/,
  );
  await expectAccessible(page);
});

test('optional details are recorded, and a wrong one is shown where it is', async ({
  page,
  system,
}) => {
  await system.setClock('2026-12-20T09:00:00Z');
  const person = uniquePerson('Marta');
  await signInAs(page, 'hr_officer');
  await page.goto('/members/new');
  await fillEssentials(page, person, '1990');
  await page.getByLabel('Section').selectOption('Youth');
  await page.getByText('Baptism and birth (optional)').click();
  await page.getByLabel('Baptismal name').fill('Kidane Mihret');
  await page.getByText('Education and work (optional)').click();
  await page.getByLabel('Education level').selectOption("Bachelor's degree");
  await page.getByLabel('Voice').check();
  await page.getByLabel('Law').check();
  const contact = page.getByText('Address and emergency contact (optional)');
  await contact.click();
  await page.getByLabel('Sub-city').fill('Bole');
  await page.getByLabel('Name of the emergency contact').fill('Sara Tesfaye');
  await contact.click();
  await page.getByRole('button', { name: 'Register', exact: true }).click();

  // A contact without a phone helps nobody. The part opens to show it.
  const phone = page.getByLabel('Phone of the emergency contact');
  await expect(phone).toBeFocused();
  await expectAccessible(page);
  await phone.fill('0711223344');
  await page.getByRole('button', { name: 'Register', exact: true }).click();

  await expect(page.getByRole('main')).toContainText('Kidane Mihret');
  await expect(page.getByRole('main')).toContainText('Youth');
  await page.getByRole('link', { name: 'Education and work' }).click();
  await expect(page.getByRole('main')).toContainText("Bachelor's degree");
  await expect(page.getByRole('main')).toContainText('Voice, Law');
  await page.getByRole('link', { name: 'Contact' }).click();
  await expect(page.getByRole('main')).toContainText('Bole');
  await expect(page.getByRole('link', { name: '+251711223344' })).toBeVisible();
});

test('a profile still names what was retired from the lists since', async ({ page, system }) => {
  await system.setClock('2026-12-20T09:00:00Z');
  const asAdministrator = () => page.request.post('/api/session', { data: ADMINISTRATOR });
  await asAdministrator();
  // Items of its own, so that nothing that other tests choose is retired.
  const item = async (list: string) => {
    const name = uniqueName('Item');
    const path = `/api/lists/${list}/items`;
    const { id } = await (await page.request.post(path, { data: { name } })).json();
    const retire = () => page.request.patch(`${path}/${id}`, { data: { retired: true } });
    return { id, name, retire };
  };
  const items = [
    await item('education_levels'),
    await item('occupations'),
    await item('employment'),
    await item('skills'),
  ] as const;
  const [level, occupation, employment, skill] = items;
  await page.context().clearCookies();
  await signInAs(page, 'records_officer');
  const registered = await page.request.post('/api/people', {
    data: {
      ...uniquePerson('Abel'),
      personal: { gender: 'male', birthDate: { date: '2000-09-12', precision: 'day' } },
      contact: { phones: ['0911 23 45 67'] },
      work: {
        educationLevelId: level.id,
        occupationId: occupation.id,
        employmentId: employment.id,
        skillIds: [skill.id],
      },
    },
  });
  const { id } = await registered.json();
  await asAdministrator();
  for (const { retire } of items) expect((await retire()).ok()).toBe(true);

  await page.context().clearCookies();
  await signInAs(page, 'hr_head');
  await page.goto(`/members/${id}/work`);

  for (const { name } of items) await expect(page.getByRole('main')).toContainText(name);
});

test('a birth date in the future and a child too young for a Section are explained', async ({
  page,
  system,
}) => {
  await system.setClock('2026-12-20T09:00:00Z');
  await signInAs(page, 'records_officer');
  await page.goto('/members/new');
  const person = uniquePerson('Liya');
  await fillEssentials(page, person, '2020');
  const year = page.getByRole('group', { name: 'Birth date' }).getByLabel('Year');
  await expect(year).toHaveAccessibleDescription('The birth date is in the future. Check it.');
  await page.getByRole('button', { name: 'Register', exact: true }).click();
  await expect(year).toBeFocused();

  // This year's middle is still to come, but the year itself has begun.
  await year.fill('2019');
  await expect(year).toHaveAccessibleDescription('');
  await expect(page.getByRole('main')).toContainText('Age 0: too young for a Section');
  await fillGuardian(page, uniquePerson('Sara'));
  await page.getByRole('button', { name: 'Register', exact: true }).click();
  await expect(page.getByRole('main')).toContainText('No Section yet');
  await expect(page.getByRole('main')).toContainText('2019 E.C. (approximate)');
});

test('a Section Head sees only their Section, and a System Administrator no personal details', async ({
  page,
  system,
}) => {
  await system.setClock('2026-12-20T09:00:00Z');
  const [child, adult] = [uniquePerson('Hana'), uniquePerson('Yonas')];
  await signInAs(page, 'records_officer');
  const addresses: string[] = [];
  for (const [person, year] of [
    [child, '2008'],
    [adult, '1980'],
  ] as const) {
    await page.goto('/members/new');
    await fillEssentials(page, person, year);
    if (person === child) await fillGuardian(page, uniquePerson('Sara'));
    await page.getByRole('button', { name: 'Register', exact: true }).click();
    await expect(page.getByRole('status')).toHaveText('The Learner is registered.');
    addresses.push(new URL(page.url()).pathname);
  }
  await page.context().clearCookies();

  await signInAs(page, 'section_head', 'Children');
  await (await openMenu(page)).getByRole('link', { name: 'Register of people' }).click();
  await expect(page.getByRole('main')).toContainText('You see only the people of: Children.');
  await expect(page.getByRole('link', { name: 'Register a person' })).toHaveCount(0);
  await expect(page.getByRole('row', { name: new RegExp(child.fatherName) })).toBeVisible();
  await expect(page.getByRole('row', { name: new RegExp(adult.fatherName) })).toHaveCount(0);
  await page.goto(`${addresses[0]}/contact`);
  await expect(page.getByRole('link', { name: '+251911234567' })).toBeVisible();
  await page.goto(addresses[1]!);
  await expect(page.getByRole('alert')).toContainText('You do not have access to this');
  await page.goto('/members/new');
  await expect(page.getByRole('heading', { name: 'No access' })).toBeVisible();
  await page.context().clearCookies();

  await signIn(page);
  await page.goto(addresses[0]!);
  await expect(page.getByRole('heading', { name: new RegExp(child.fatherName) })).toBeVisible();
  await expect(
    page.getByRole('navigation', { name: 'Parts of the profile' }).getByRole('link'),
  ).toHaveText(['Overview', 'Membership', 'Change history']);
  await expect(page.getByRole('main')).not.toContainText('Birth date');
  await page.goto(`${addresses[0]}/contact`);
  await expect(page.getByRole('heading', { name: 'Page not found' })).toBeVisible();
});

test('the form and the profile speak Amharic', async ({ page, system }) => {
  await system.setClock('2026-12-20T09:00:00Z');
  await signInAs(page, 'records_officer');
  await page.goto('/members/new');
  const person = uniquePerson('Abel');
  await fillEssentials(page, person, '2008');
  await fillGuardian(page, uniquePerson('Sara'));
  await openMenu(page);
  await page.getByRole('radio', { name: amharicPreferences.languageName }).click();
  await expect(page.getByRole('heading', { name: amharic.register.title })).toBeVisible();
  await expect(page.getByLabel(amharic.fields.fatherName, { exact: true })).toHaveValue(
    person.fatherName,
  );
  await page.getByRole('button', { name: amharic.register.submit, exact: true }).click();

  await expect(page.getByRole('main')).toContainText(amharic.noMemberNumber);
  await expect(page.getByRole('main')).toContainText(amharic.genders.female);
  await expectAccessible(page);
});
