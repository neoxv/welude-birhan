import { fullName } from '@wbssms/shared/people';
import amharic from '../packages/shared/locales/am/membership.json' with { type: 'json' };
import amharicPreferences from '../packages/shared/locales/am/preferences.json' with { type: 'json' };
import { fillEssentials, uniquePerson } from './support/people.ts';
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
import { signInAs, signInAsHrHead } from './support/users.ts';

test.beforeEach(({ system }) => system.setClock('2026-12-20T09:00:00Z'));

/** Registers a Member with a Permanent Form, as an HR Officer, and gives the address of the profile. */
async function newMember(page: Page): Promise<string> {
  await signInAs(page, 'hr_officer');
  await page.goto('/members/new');
  await page.getByLabel('Form', { exact: true }).selectOption('Permanent Form');
  await fillEssentials(page, uniquePerson('Yonas'), '1990');
  await page.getByLabel('I have seen proof that Year 2 is completed').check();
  await page.getByLabel('The person has signed the believer declaration').check();
  await page.getByLabel('The person has accepted the bylaws').check();
  await page.getByRole('button', { name: 'Register', exact: true }).click();
  await expect(page.getByRole('status').first()).toHaveText(/^The Member is registered/);
  return `${new URL(page.url()).pathname}/membership`;
}

const parts = (page: Page) => ({
  main: page.getByRole('main'),
  status: page.getByRole('region', { name: 'Membership' }).getByRole('status'),
  open: () => page.getByText('Record a decision', { exact: true }).click(),
  decision: page.getByLabel('Decision', { exact: true }),
  submit: page.getByRole('button', { name: 'Record the decision' }),
  timeline: page.getByRole('table', { name: 'Timeline' }),
});

/** Fills in a date in the Ethiopian calendar. */
async function fillDate(page: Page, name: string, day: string, month: string, year = '2019') {
  const group = page.getByRole('group', { name });
  await group.getByLabel('Day').fill(day);
  await group.getByLabel('Month').selectOption(month);
  await group.getByLabel('Year').fill(year);
}

test('an HR Head records decisions, and the timeline shows them', async ({ page }) => {
  const profile = await newMember(page);
  await signInAsHrHead(page);
  await page.goto(profile);
  const { main, status, open, decision, submit, timeline } = parts(page);

  await open();
  await expect(decision.getByRole('option')).toHaveText([
    ...['Choose', 'Leave', 'Suspension', 'Termination', 'Move to another Section'],
  ]);
  await expect(main).toContainText('0 completed years as a Regular Member are on record');
  await submit.click();
  await expect(decision).toBeFocused();
  await expectAccessible(page);

  await decision.selectOption('Leave');
  await fillDate(page, 'Last day', '30', '4 – Tahsas');
  await submit.click();
  await expect(status).toHaveText('The decision is recorded.');
  await expect(main).toContainText('On Leave, from 11 Tahsas 2019 E.C. to 30 Tahsas 2019 E.C.');
  await expect(timeline.getByRole('row', { name: /Status: Active 1 Tir 2019/ })).toContainText(
    'By itself',
  );

  // A suspension during the leave needs more, and takes its place.
  await open();
  await decision.selectOption('Suspension');
  await submit.click();
  const lastDay = page.getByRole('group', { name: 'Last day' });
  await expect(lastDay.getByLabel('Day')).toBeFocused();
  await fillDate(page, 'Last day', '1', '5 – Tir');
  await submit.click();
  await expect(page.getByLabel('Reason', { exact: true })).toBeFocused();
  await page.getByLabel('Reason', { exact: true }).fill('Disturbed the choir');
  await page.getByLabel('Reference of the decision').fill('MC/31/2019');
  await expectAccessible(page);
  await submit.click();
  await expect(main).toContainText('Suspended, from 11 Tahsas 2019 E.C. to 1 Tir 2019 E.C.');
  const suspended = timeline.getByRole('row', { name: /Status: Suspended/ });
  await expect(suspended).toContainText('Disturbed the choir');
  await expect(suspended).toContainText('Reference of the decision: MC/31/2019');
  await expect(timeline.getByRole('row', { name: /On Leave/ })).toContainText('Never applied');

  await open();
  await decision.selectOption('Termination');
  await submit.click();
  const why = page.getByLabel('Reason in the bylaws');
  await expect(why).toBeFocused();
  await why.selectOption({ label: 'Transfer-out' });
  await page.getByLabel('Reference of the decision').fill('MC/40/2019');
  await submit.click();
  await expect(page.getByLabel('Reference of the transfer letter')).toBeFocused();
  await page.getByLabel('Reference of the transfer letter').fill('L/7');
  await submit.click();
  await expect(main).toContainText('Terminated, since 11 Tahsas 2019 E.C.');

  await open();
  await expect(decision.getByRole('option')).toHaveText([
    ...['Choose', 'Readmission', 'Move to another Section'],
  ]);
  await openMenu(page);
  await page.getByRole('radio', { name: amharicPreferences.languageName }).click();
  await expect(main).toContainText(amharic.timeline.title);
  await expect(main).toContainText(amharic.decisions.title);
  await expectAccessible(page);
});

test('the day decides what is offered', async ({ page, system }) => {
  const profile = await newMember(page);
  await signInAsHrHead(page);
  await page.goto(profile);
  const { main, status, open, decision, submit, timeline } = parts(page);

  await open();
  await fillDate(page, 'First day', '10', '4 – Tahsas');
  await expect(main).toContainText('The Status can change from 11 Tahsas 2019 E.C. on.');
  await expect(decision.getByRole('option')).toHaveText(['Choose']);
  await fillDate(page, 'First day', '1', '5 – Tir');
  await decision.selectOption('Move to another Section');
  await submit.click();
  await expect(page.getByLabel('New Section')).toBeFocused();
  await page.getByLabel('New Section').selectOption('Adults');
  await submit.click();
  await expect(status).toHaveText('The decision is recorded.');
  await expect(timeline.getByRole('row', { name: /Section: Adults 1 Tir 2019/ })).toBeVisible();

  // The move is still to come, so one for today would replace it.
  await open();
  await decision.selectOption('Move to another Section');
  await expect(main).toContainText('A change recorded for 1 Tir 2019 E.C. will be replaced.');
  await system.setClock('2027-01-09T09:00:00Z');
  await page.reload();
  await expect(main).toContainText('Adults');
});

test('an HR Head cannot decide about themselves, and others see no reasons', async ({ page }) => {
  const own = await signInAsHrHead(page);
  await page.goto('/members');
  await page.getByRole('link', { name: fullName(own) }).click();
  await page.getByRole('link', { name: 'Membership' }).click();
  const { main, timeline } = parts(page);
  await expect(main).toContainText('This is your own record. Another HR Head records decisions');
  await expect(page.getByText('Record a decision', { exact: true })).toHaveCount(0);
  await expect(timeline.getByRole('row', { name: /Section: Adults/ })).toBeVisible();
  await expectAccessible(page);

  // Without a link to anyone, nobody knows whose own record it is.
  const profile = await newMember(page);
  await signInAs(page, 'hr_head');
  await page.goto(profile);
  await expect(main).toContainText('A System Administrator has to link your account');

  await signInAs(page, 'records_officer');
  await page.goto(profile);
  await expect(timeline.getByRole('row', { name: /Status: Active/ })).toContainText(
    'Permanent Form',
  );
  await expect(page.getByText('Record a decision', { exact: true })).toHaveCount(0);
});

test('a System Administrator says who a user is', async ({ page }) => {
  const person = uniquePerson('Bekele');
  await signInAs(page, 'records_officer');
  await page.goto('/members/new');
  await fillEssentials(page, person, '1990');
  await page.getByRole('button', { name: 'Register', exact: true }).click();
  await expect(page.getByRole('status').first()).toHaveText('The Learner is registered.');

  await page.context().clearCookies();
  await signIn(page);
  await page.goto('/admin/users/new');
  await page.getByLabel('Username').fill(uniqueName('bekele'));
  await page.getByLabel('First password').fill('made-up-passphrase');
  await page.getByRole('button', { name: 'Add the user' }).click();
  const link = page.getByRole('region', { name: 'Who this is' });
  await expect(link).toContainText('Not linked to anyone in the register.');
  await link.getByText('Link to a person').click();
  await link.getByRole('button', { name: 'Link', exact: true }).click();
  await expect(link.getByLabel('Find by name')).toBeFocused();
  await link.getByLabel('Find by name').fill(person.fatherName);
  await link.getByRole('button', { name: 'Search' }).click();
  await link.getByLabel(fullName(person)).check();
  await expectAccessible(page);
  await link.getByRole('button', { name: 'Link', exact: true }).click();

  const status = page.getByRole('status').first();
  await expect(status).toHaveText('The user is linked to this person.');
  await expect(link.getByRole('link', { name: fullName(person) })).toBeVisible();
  await expectAccessible(page);
  await link.getByRole('button', { name: 'Remove the link' }).click();
  await expect(status).toHaveText('The user is no longer linked to anyone.');
  await expect(link).toContainText('Not linked to anyone in the register.');

  await page.getByRole('link', { name: 'All users' }).click();
  await page.getByRole('link', { name: ADMINISTRATOR.username, exact: true }).click();
  await expect(link).toContainText('Another System Administrator says who you are.');
});
