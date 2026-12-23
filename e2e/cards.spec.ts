import { readFile } from 'node:fs/promises';
import { fullName } from '@wbssms/shared/people';
import { readCards } from '../apps/api/test/support/read-cards.ts';
import amharic from '../packages/shared/locales/am/cards.json' with { type: 'json' };
import amharicPreferences from '../packages/shared/locales/am/preferences.json' with { type: 'json' };
import { type Names, uniquePerson } from './support/people.ts';
import { expect, expectAccessible, openMenu, type Page, test } from './support/test.ts';
import { signInAs } from './support/users.ts';

/** Registers a Learner who is 26 years old, with a request because the form has tests of its own. */
async function register(page: Page, names: Names): Promise<string> {
  const response = await page.request.post('/api/people', {
    data: {
      ...names,
      personal: { gender: 'male', birthDate: { date: '2000-09-12', precision: 'day' } },
      contact: { phones: ['0911234567'] },
    },
  });
  expect(response.status()).toBe(201);
  return ((await response.json()) as { id: string }).id;
}

/** Presses a button that makes a file, and reads the cards in it. */
async function saveCards(page: Page, button: string) {
  const saving = page.waitForEvent('download');
  await page.getByRole('button', { name: button, exact: true }).click();
  const download = await saving;
  expect(download.suggestedFilename()).toBe('member-cards.pdf');
  return readCards(await readFile(await download.path()));
}

test('an officer prints the cards of some people in a Section', async ({ page, system }) => {
  await system.setClock('2026-12-20T09:00:00Z');
  const [abel, sara, other] = [
    uniquePerson('Abel'),
    uniquePerson('Sara'),
    uniquePerson('Yonas'),
  ] as const;
  await signInAs(page, 'records_officer');
  for (const person of [abel, sara, other]) await register(page, person);
  await page.goto('/');
  await (await openMenu(page)).getByRole('link', { name: 'Member Cards' }).click();
  await page.getByLabel('Section').selectOption('Youth');

  const print = page.getByRole('button', { name: 'Print cards' });
  await expect(page.getByLabel(fullName(abel))).toBeVisible();
  await expect(print).toBeHidden();
  await page.getByRole('button', { name: 'Choose everyone' }).click();
  await expect(page.getByLabel(fullName(other))).toBeChecked();
  await page.getByRole('button', { name: 'Choose nobody' }).click();
  await expect(page.getByLabel(fullName(other))).not.toBeChecked();
  await page.getByLabel(fullName(abel)).check();
  await page.getByLabel(fullName(sara)).check();
  await expect(page.getByText('2 people chosen')).toBeVisible();
  await expect(page.getByRole('figure')).toContainText(fullName(abel));
  await expectAccessible(page);

  const [sheet] = await saveCards(page, 'Print cards');

  await expect(page.getByText('The file with 2 cards is among your downloads.')).toBeVisible();
  expect(sheet!.codes).toHaveLength(2);
  expect(sheet!.text).toContain(fullName(abel));
  expect(sheet!.text).toContain(fullName(sara));
  expect(sheet!.text).not.toContain(fullName(other));
});

test('a lost card is cancelled and the next one has another code', async ({ page, system }) => {
  await system.setClock('2026-12-20T09:00:00Z');
  await signInAs(page, 'hr_officer');
  const id = await register(page, uniquePerson('Marta'));
  await page.goto(`/members/${id}`);
  await page.getByRole('link', { name: 'Card', exact: true }).click();
  const main = page.getByRole('main');
  await expect(main).toContainText('Works since 11 Tahsas 2019 E.C.');
  const [first] = await saveCards(page, 'Print the card');
  await expectAccessible(page);

  await page.getByText('The card is lost').click();
  await expectAccessible(page);
  await page.getByRole('button', { name: 'Cancel the code' }).click();

  await expect(page.getByText('The code no longer works.')).toBeVisible();
  await expect(main).toContainText('Cancelled on 11 Tahsas 2019 E.C.');
  await expect(page.getByText('The card is lost')).toBeHidden();
  const [second] = await saveCards(page, 'Print the card');
  await expect(main).toContainText('Works since 11 Tahsas 2019 E.C.');
  expect(second!.codes[0]!.text).not.toBe(first!.codes[0]!.text);

  // Another officer has an old page open.
  await page.route('**/card/cancel', (route) =>
    route.fulfill({ status: 409, json: { code: 'cards.code_changed', message: '' } }),
  );
  await page.getByText('The card is lost').click();
  await page.getByRole('button', { name: 'Cancel the code' }).click();
  await expect(page.getByRole('alert')).toContainText('has been cancelled in the meantime');
  await expectAccessible(page);

  await openMenu(page);
  await page.getByRole('radio', { name: amharicPreferences.languageName }).click();
  await expect(main).toContainText(amharic.person.explanation);
});

test('an officer limited to one Section sees only that one, and others no cards at all', async ({
  page,
  system,
}) => {
  await system.setClock('2026-12-20T09:00:00Z');
  await signInAs(page, 'records_officer', 'Adults');
  await page.goto('/cards');
  await expect(page.getByLabel('Section').getByRole('option')).toHaveText(['Adults']);
  await expect(page.getByLabel('Section')).toHaveValue(/./);

  await page.context().clearCookies();
  await signInAs(page, 'hr_head');
  await expect((await openMenu(page)).getByRole('link', { name: 'Member Cards' })).toBeHidden();
  await page.goto('/cards');
  await expect(page.getByRole('heading', { name: 'No access' })).toBeVisible();
});
