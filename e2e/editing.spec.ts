import amharicPreferences from '../packages/shared/locales/am/preferences.json' with { type: 'json' };
import amharic from '../packages/shared/locales/am/editing.json' with { type: 'json' };
import { uniquePerson } from './support/people.ts';
import { expect, expectAccessible, openMenu, type Page, test } from './support/test.ts';
import { signInAs } from './support/users.ts';

/** Registers a 19-year-old as the signed-in officer, and gives the address of the profile. */
async function registerYonas(page: Page): Promise<string> {
  const registered = await page.request.post('/api/people', {
    data: {
      ...uniquePerson('Yonas'),
      personal: { gender: 'male', birthDate: { date: '2007-09-12', precision: 'day' } },
      contact: { phones: ['0911 23 45 67'], address: { subCity: 'Bole' } },
    },
  });
  return `/members/${(await registered.json()).id}`;
}

const SAVED = 'The changes are saved.';
const tabs = (page: Page) => page.getByRole('navigation', { name: 'Parts of the profile' });

test('an HR Officer corrects details with a reason, and finds the past values', async ({
  page,
  system,
}) => {
  await system.setClock('2026-12-20T09:00:00Z');
  await signInAs(page, 'hr_officer');
  const profile = await registerYonas(page);
  await page.goto(`${profile}/history`);
  await expect(page.getByRole('main')).toContainText('Nothing has been changed since');

  await page.goto(`${profile}/contact`);
  await page.getByRole('button', { name: 'Edit the contact details' }).click();
  await expect(page.getByRole('heading', { name: 'Edit the contact details' })).toBeFocused();
  await expect(page.getByLabel('Phone 1 (the one to call)')).toHaveValue('+251911234567');
  await expectAccessible(page);
  await page.getByRole('button', { name: 'Save the changes' }).click();
  await expect(page.getByText('Nothing has been changed yet.')).toBeVisible();

  // A wrong phone is shown where it is, also if the place before it was cleared.
  await page.getByLabel('Phone 1 (the one to call)').fill('');
  await page.getByLabel('Phone 2').fill('0922');
  await page.getByRole('button', { name: 'Save the changes' }).click();
  await expect(page.getByLabel('Phone 2')).toBeFocused();
  await expect(page.getByLabel('Phone 2')).toHaveAccessibleDescription(
    'Enter a whole phone number',
  );
  await page.getByLabel('Phone 2').fill('0922 00 00 02');
  await page.getByLabel('Kebele').fill('7');
  await page.getByRole('button', { name: 'Save the changes' }).click();
  const reason = page.getByLabel('Reason for the change');
  await expect(reason).toBeFocused();
  await expect(reason).toHaveAccessibleDescription(/^Say why/);
  await expect(page.getByLabel('Kebele')).toHaveValue('7');
  await expectAccessible(page);
  await reason.fill('He has a new number');
  await page.getByRole('button', { name: 'Save the changes' }).click();

  await expect(page.getByText(SAVED)).toBeVisible();
  await expect(page.getByRole('link', { name: '+251922000002' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Edit the contact details' })).toBeFocused();

  // Filling in what was missing needs no reason. The birth date stays as it was.
  await tabs(page).getByRole('link', { name: 'Overview' }).click();
  await page.getByRole('button', { name: 'Edit the name, birth and baptism' }).click();
  await page.getByLabel('Baptismal name').fill('Kidane Mariam');
  await page.getByRole('button', { name: 'Save the changes' }).click();
  await expect(page.getByText(SAVED)).toBeVisible();
  await tabs(page).getByRole('link', { name: 'Education and work' }).click();
  await page.getByRole('button', { name: 'Edit education and work' }).click();
  await page.getByLabel('Occupation').selectOption('Teacher');
  await page.getByLabel('Voice').check();
  await page.getByRole('button', { name: 'Save the changes' }).click();
  // The form has the word too, among its options.
  await expect(page.getByText(SAVED)).toBeVisible();
  await expect(page.getByRole('main')).toContainText('Teacher');

  await tabs(page).getByRole('link', { name: 'Change history' }).click();
  const history = page.getByRole('table', { name: 'Change history' });
  await expect(history.getByRole('row')).toHaveCount(6);
  await expect(history.getByRole('row', { name: /Phones/ })).toContainText(
    /Phones\+251911234567\+251922000002He has a new number/,
  );
  await expect(history.getByRole('row', { name: /Occupation/ })).toContainText(
    /OccupationNot recordedTeacherFilled in/,
  );
  await expectAccessible(page);
});

test('of two people who edit the same record, the later one loses nothing that was typed', async ({
  page,
  browser,
  system,
}) => {
  await system.setClock('2026-12-20T09:00:00Z');
  await signInAs(page, 'records_officer');
  const profile = await registerYonas(page);
  const context = await browser.newContext({ baseURL: system.url });
  const other = await context.newPage();
  await signInAs(other, 'hr_officer');
  for (const each of [page, other]) {
    await each.goto(`${profile}/contact`);
    await each.getByRole('button', { name: 'Edit the contact details' }).click();
    await expect(each.getByLabel('Sub-city')).toHaveValue('Bole');
  }
  await other.getByLabel('Sub-city').fill('Arada');
  await other.getByLabel('Woreda').fill('3');
  await other.getByLabel('Reason for the change').fill('He has moved');
  await other.getByRole('button', { name: 'Save the changes' }).click();
  await expect(other.getByText(SAVED)).toBeVisible();

  await page.getByLabel('Sub-city').fill('Yeka');
  await page.getByLabel('Landmark').fill('Near the post office');
  await page.getByLabel('Reason for the change').fill('His sister said so');
  await page.getByRole('button', { name: 'Save the changes' }).click();

  await expect(
    page.getByRole('heading', { name: 'Someone else has changed this record' }),
  ).toBeFocused();
  const meanwhile = page.getByRole('table', { name: 'Someone else has changed this record' });
  await expect(meanwhile.getByRole('row', { name: /Sub-city/ })).toHaveText(
    'Sub-cityBoleAradaYeka',
  );
  await expect(meanwhile.getByRole('row', { name: /Woreda/ })).toHaveText(
    'WoredaNot recorded3Kept as it is now',
  );
  await expect(page.getByLabel('Sub-city')).toHaveValue('Yeka');
  await expect(page.getByLabel('Landmark')).toHaveValue('Near the post office');
  await expect(page.getByLabel('Woreda')).toHaveValue('3');
  await expect(page.getByLabel('Reason for the change')).toHaveValue('His sister said so');
  await expectAccessible(page);
  await page.getByRole('button', { name: 'Save the changes' }).click();

  await expect(page.getByText(SAVED)).toBeVisible();
  await expect(page.getByRole('main')).toContainText(/Sub-cityYekaWoreda3/);
  await context.close();
});

test('a birth date that does not fit the Category is saved once the officer has confirmed it', async ({
  page,
  system,
}) => {
  await system.setClock('2026-12-20T09:00:00Z');
  await signInAs(page, 'records_officer');
  const registered = await page.request.post('/api/members', {
    data: {
      ...uniquePerson('Yonas'),
      personal: { gender: 'male', birthDate: { date: '2007-09-12', precision: 'day' } },
      contact: { phones: ['0911 23 45 67'] },
      family: { guardian: { relative: { kind: 'new', ...uniquePerson('Sara') } } },
      form: {
        ...{ type: 'permanent', completionVerified: true },
        ...{ believerDeclared: true, bylawsAccepted: true },
      },
    },
  });
  await page.goto(`/members/${(await registered.json()).id}`);
  await page.getByRole('button', { name: 'Edit the name, birth and baptism' }).click();
  const year = page.getByRole('group', { name: 'Birth date' }).getByLabel('Year');
  await year.fill('2003');
  await page.getByLabel('Reason for the change').fill('The baptism paper says so');
  await page.getByRole('button', { name: 'Save the changes' }).click();

  const warning = page.getByRole('heading', { name: 'The new age does not fit the Category' });
  const confirm = page.getByRole('button', { name: 'The birth date is right, save it' });
  await expect(warning).toBeFocused();
  await expect(confirm).toBeInViewport({ ratio: 1 });
  await expectAccessible(page);
  // It was asked about 2003, not about whatever is typed afterwards.
  await year.fill('2004');
  await confirm.click();
  await expect(warning).toBeFocused();
  await expect(page.getByText(SAVED)).toHaveCount(0);
  await confirm.click();

  await expect(page.getByText(SAVED)).toBeVisible();
  await expect(page.getByRole('main')).toContainText('1 Meskerem 2004');
  await expect(warning).toHaveCount(0);
});

test('spiritual details are for HR alone, and others do not learn that they exist', async ({
  page,
  system,
}) => {
  await system.setClock('2026-12-20T09:00:00Z');
  await signInAs(page, 'hr_officer');
  const profile = await registerYonas(page);
  await page.goto(profile);
  await tabs(page).getByRole('link', { name: 'Spiritual' }).click();
  await page.getByRole('button', { name: 'Edit the spiritual details' }).click();
  await page.getByLabel('Confessor father').fill('Abba Tesfa');
  await page.getByLabel('Repentance status').selectOption('Regular');
  await page.getByRole('button', { name: 'Save the changes' }).click();
  await expect(page.getByText(SAVED)).toBeVisible();
  await expect(page.getByRole('main')).toContainText('Abba Tesfa');
  await expectAccessible(page);

  await page.context().clearCookies();
  await signInAs(page, 'hr_head');
  await page.goto(`${profile}/spiritual`);
  await expect(page.getByRole('main')).toContainText('Abba Tesfa');
  await expect(page.getByRole('button', { name: /Edit/ })).toHaveCount(0);
  await page.getByRole('button', { name: 'Show the change history' }).click();
  await expect(page.getByRole('row', { name: /Confessor father/ })).toContainText(
    /Not recordedAbba TesfaFilled in/,
  );

  for (const [role, section] of [
    ['records_officer', undefined],
    ['section_head', 'Youth'],
  ] as const) {
    await page.context().clearCookies();
    await signInAs(page, role, section);
    await page.goto(`${profile}/history`);
    await expect(page.getByRole('main')).toContainText('Nothing has been changed since');
    await expect(page.locator('body')).not.toContainText(/spiritual|confessor|repentance/i);
    await page.goto(`${profile}/spiritual`);
    await expect(page.getByRole('heading', { name: 'Page not found' })).toBeVisible();
  }
});

test('editing and the history speak Amharic', async ({ page, system }) => {
  await system.setClock('2026-12-20T09:00:00Z');
  await signInAs(page, 'hr_officer');
  await page.goto(`${await registerYonas(page)}/contact`);
  await openMenu(page);
  await page.getByRole('radio', { name: amharicPreferences.languageName }).click();
  await page.getByRole('button', { name: amharic.editContact }).click();
  await page.getByLabel(amharic.reason.label).fill('He has moved');
  await page.locator('[name=subCity]').fill('Arada');
  await page.getByRole('button', { name: amharic.save }).click();
  await expect(page.getByText(amharic.saved)).toBeVisible();

  await page.getByRole('link', { name: amharic.history.title }).click();
  await expect(page.getByRole('table', { name: amharic.history.title })).toContainText('Arada');
  await expectAccessible(page);
});
