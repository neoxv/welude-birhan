import amharic from '../packages/shared/locales/am/merging.json' with { type: 'json' };
import amharicPreferences from '../packages/shared/locales/am/preferences.json' with { type: 'json' };
import { type Names, uniquePerson } from './support/people.ts';
import { expect, expectAccessible, openMenu, type Page, test } from './support/test.ts';
import { signInAs, signInAsHrHead } from './support/users.ts';

const PERMANENT = {
  ...{ type: 'permanent', completionVerified: true },
  ...{ believerDeclared: true, bylawsAccepted: true },
};

/** Puts someone on record as the signed-in officer, and decides that they are nobody else. */
async function register(
  page: Page,
  names: Names,
  phone: string,
  form?: object,
  { bornOn = '1990-01-01', ...more }: { bornOn?: string; family?: object } = {},
): Promise<string> {
  const birthDate = { date: bornOn, precision: 'day' };
  const search = { ...names, as: 'learner', birthDate, phones: [phone] };
  const found = await page.request.post('/api/duplicates/search', { data: search });
  const { items } = (await found.json()) as { items: { id: string }[] };
  const registered = await page.request.post(form ? '/api/members' : '/api/people', {
    data: {
      ...names,
      personal: { gender: 'male', birthDate },
      contact: { phones: [phone] },
      notDuplicateOf: items.map(({ id }) => id),
      ...(form && { form }),
      ...more,
    },
  });
  expect(registered.status(), await registered.text()).toBe(201);
  return ((await registered.json()) as { id: string }).id;
}

/**
 * Someone who is on record twice. Whoever registered them said that they were two people, so the
 * list does not show them until a name is corrected.
 */
async function registerTwice(page: Page, form?: object) {
  const names = uniquePerson('Yonas');
  const first = await register(page, names, '0911 23 45 67', form);
  const second = await register(page, { ...names, givenName: 'Yonnas' }, '0922 00 00 02', form);
  return { first, second, names };
}
const compare = (page: Page, { first, second }: { first: string; second: string }) =>
  page.goto(`/members/duplicates?one=${first}&other=${second}`);
const table = (page: Page) => page.getByRole('table', { name: 'The two records side by side' });

test('an officer compares two records, chooses what to keep and joins them', async ({
  page,
  system,
}) => {
  await system.setClock('2026-12-20T09:00:00Z');
  await signInAs(page, 'records_officer');
  const pair = await registerTwice(page);
  await compare(page, pair);
  await expect(page.getByRole('heading', { name: 'Comparison' })).toBeFocused();
  await expect(table(page).getByRole('row', { name: /^Given name/ })).toContainText('Different');
  await expect(table(page).getByRole('row', { name: /^Father's name/ })).not.toContainText(
    'Different',
  );
  await expectAccessible(page);

  await page.getByRole('button', { name: 'Continue' }).click();
  await expect(page.getByRole('radio', { name: /^Given name: keep/ }).first()).toBeFocused();
  await expectAccessible(page);
  await page.getByRole('radio', { name: 'Given name: keep Yonas', exact: true }).check();
  await page.getByRole('radio', { name: 'Phones: keep both' }).check();
  const record = page.getByRole('group', { name: 'Which record goes on?' });
  await record.getByRole('radio', { name: /Yonas / }).check();
  await page.getByRole('button', { name: 'Continue' }).click();
  await expect(page.getByLabel('How you know that they are one person')).toBeFocused();
  await page.getByLabel('How you know that they are one person').fill('He told us so');
  await page.getByRole('button', { name: 'Continue' }).click();

  await expect(page.getByRole('heading', { name: 'What will be kept' })).toBeFocused();
  const main = page.getByRole('main');
  await expect(main).toContainText('Joining two records cannot be undone.');
  await expect(main).toContainText('+251911234567, +251922000002');
  await expectAccessible(page);
  // What was chosen is still there after another look.
  await page.getByRole('button', { name: 'Change it' }).click();
  await expect(page.getByRole('radio', { name: 'Phones: keep both' })).toBeChecked();
  await page.getByRole('button', { name: 'Continue' }).click();
  await page.getByRole('button', { name: 'Join the records for good' }).click();

  await expect(page.getByText('The two records are joined.')).toBeVisible();
  await page.getByRole('link', { name: 'Open the profile' }).click();
  await expect(page).toHaveURL(new RegExp(`/members/${pair.first}$`));

  // An old link leads to the record that was kept, and to the same part of it.
  await page.goto(`/members/${pair.second}/history`);
  await expect(page).toHaveURL(new RegExp(`/members/${pair.first}/history$`));
  const history = page.getByRole('table', { name: 'Change history' });
  await expect(history).toContainText('In the record that was joined with this one');
  await expect(history).toContainText('Yonnas');
});

test('the list shows who may be the same until an officer decides', async ({ page, system }) => {
  await system.setClock('2026-12-20T09:00:00Z');
  await signInAs(page, 'records_officer');
  const names = uniquePerson('Selam');
  await register(page, names, '0911 23 45 67');
  const other = await register(page, uniquePerson('Betty'), '0911 23 45 67');
  const details = `/api/people/${other}/details`;
  const { version } = (await (await page.request.get(details)).json()) as { version: number };
  const corrected = await page.request.patch(details, {
    data: { version, reason: 'Misheard', changes: names },
  });
  expect(corrected.status(), await corrected.text()).toBe(204);

  await page.goto('/');
  await (await openMenu(page)).getByRole('link', { name: 'Duplicates' }).click();
  const pair = page.getByRole('link', {
    name: new RegExp(`${names.fatherName}.*${names.fatherName}`),
  });
  await pair.click();
  await expect(page.getByRole('main')).toContainText('The names sound the same');
  await expect(pair).toHaveAttribute('aria-current', 'true');
  await openMenu(page);
  await page.getByRole('radio', { name: amharicPreferences.languageName }).click();
  await expect(page.getByRole('heading', { name: amharic.compare.title })).toBeVisible();
  await page.getByRole('button', { name: amharic.notSame.submit }).click();
  await expect(page.getByRole('status').filter({ hasText: names.fatherName })).toBeVisible();
  await expect(pair).toBeHidden();
});

test('an officer finds any two people by name to compare them', async ({ page, system }) => {
  await system.setClock('2026-12-20T09:00:00Z');
  await signInAs(page, 'records_officer');
  const { first, second, names } = await registerTwice(page);
  await page.goto('/members/duplicates');
  await page.getByText('Compare two other people').click();
  for (const [index, group] of ['First person', 'Second person'].entries()) {
    const part = page.getByRole('group', { name: group });
    await part.getByLabel('Find by name').fill(names.fatherName);
    await part.getByRole('button', { name: 'Search' }).click();
    await part.getByRole('radio', { name: index === 0 ? /^Yonas/ : /^Yonnas/ }).check();
  }
  await expectAccessible(page);
  await page.getByRole('button', { name: 'Compare', exact: true }).click();
  await expect(table(page)).toBeVisible();
  const { searchParams } = new URL(page.url());
  expect([searchParams.get('one'), searchParams.get('other')]).toEqual([first, second]);
});

test('an HR Head says which Membership is right before an officer joins them', async ({
  page,
  browser,
  system,
}) => {
  await system.setClock('2026-12-20T09:00:00Z');
  await signInAs(page, 'records_officer');
  const pair = await registerTwice(page, PERMANENT);

  const head = await (await browser.newContext({ baseURL: system.url })).newPage();
  await signInAsHrHead(head);
  const leave = { kind: 'status', status: 'on_leave', startsOn: '2026-12-20' };
  const decided = await head.request.post(`/api/people/${pair.second}/decisions`, { data: leave });
  expect(decided.status(), await decided.text()).toBe(204);

  await compare(page, pair);
  await expect(page.getByRole('main')).toContainText('An HR Head has to decide first');
  await expect(page.getByRole('button', { name: 'Continue' })).toBeHidden();

  await compare(head, pair);
  await expect(head.getByRole('button', { name: 'Not the same person' })).toBeHidden();
  await head.getByRole('button', { name: 'Record the decision' }).click();
  const right = head.getByRole('group', { name: 'Right are those of' });
  await expect(right.getByRole('radio').first()).toBeFocused();
  await expectAccessible(head);
  await right.getByRole('radio', { name: /On Leave/ }).check();
  await head.getByLabel('Reason', { exact: true }).fill('He is on leave');
  await head.getByRole('button', { name: 'Record the decision' }).click();
  await expect(head.getByText('The decision is recorded.')).toBeVisible();
  await expect(head.getByRole('main')).toContainText('A Records Officer can join them.');
  await head.context().close();

  await page.reload();
  await expect(page.getByRole('main')).toContainText('An HR Head decided that');
  await expect(page.getByRole('button', { name: 'Continue' })).toBeVisible();
});

test('an HR Head agrees before the time as a Regular Member changes, and an officer is not told why', async ({
  page,
  browser,
  system,
}) => {
  const names = uniquePerson('Yonas');
  await system.setClock('2026-12-20T09:00:00Z');
  await signInAs(page, 'records_officer');
  const first = await register(page, names, '0911 23 45 67', PERMANENT);
  await system.setClock('2026-12-30T09:00:00Z');
  // Nobody stays signed in for ten days.
  await page.context().clearCookies();
  await signInAs(page, 'records_officer');
  const second = await register(page, names, '0911 23 45 67', PERMANENT);

  await compare(page, { first, second });
  const main = page.getByRole('main');
  await expect(main).toContainText('An HR Head has to decide first');
  await expect(main).not.toContainText('Special Regular depends on it');

  // They were taken for two people when the second was registered, so nobody else would look at them.
  await expectAccessible(page);
  await page.getByRole('button', { name: 'Ask an HR Head' }).click();
  await expect(main).toContainText('The HR Heads now find this pair in their list.');

  const head = await (await browser.newContext({ baseURL: system.url })).newPage();
  await signInAsHrHead(head);
  await head.goto('/members/duplicates');
  await head.getByRole('link', { name: `${names.givenName} ${names.fatherName}` }).click();
  await expect(head.getByRole('heading', { name: 'Can these records be joined?' })).toBeVisible();
  await expect(head.getByRole('main')).toContainText('Special Regular depends on it');
  await expectAccessible(head);
  await head.getByRole('button', { name: 'Record the decision' }).click();
  await expect(head.getByLabel('Reason', { exact: true })).toBeFocused();
  await head.getByLabel('Reason', { exact: true }).fill('Registered twice by mistake');
  await head.getByRole('button', { name: 'Record the decision' }).click();
  await expect(head.getByText('The decision is recorded.')).toBeVisible();
  await head.context().close();

  await page.reload();
  await expect(page.getByRole('button', { name: 'Continue' })).toBeVisible();
});

test('a birth date that does not fit the Category is kept once the officer has confirmed it', async ({
  page,
  system,
}) => {
  await system.setClock('2026-12-20T09:00:00Z');
  await signInAs(page, 'records_officer');
  const names = uniquePerson('Yonas');
  const family = {
    guardian: { relative: { kind: 'new', ...uniquePerson('Sara'), phones: ['0933 00 00 01'] } },
  };
  const first = await register(page, names, '0911 23 45 67', PERMANENT);
  const second = await register(page, names, '0911 23 45 67', undefined, {
    ...{ bornOn: '2011-10-01', family },
  });
  await compare(page, { first, second });
  await page.getByRole('button', { name: 'Continue' }).click();
  await page.getByRole('radio', { name: 'Birth date: keep 20 Meskerem 2004 E.C.' }).check();
  const sections = page.getByRole('group', { name: 'Whose Sections are right?' });
  await sections.getByRole('radio').first().check();
  const record = page.getByRole('group', { name: 'Which record goes on?' });
  await record.getByRole('radio').first().check();
  await page.getByLabel('How you know that they are one person').fill('He told us so');
  await page.getByRole('button', { name: 'Continue' }).click();
  await page.getByRole('button', { name: 'Join the records for good' }).click();

  const question = page.getByRole('heading', { name: 'The new age does not fit the Category' });
  await expect(question).toBeFocused();
  await expectAccessible(page);
  await page.getByRole('button', { name: 'The birth date is right, save it' }).click();
  await expect(page.getByText('The two records are joined.')).toBeVisible();
});
