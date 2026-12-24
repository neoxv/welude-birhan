import amharic from '../packages/shared/locales/am/membership.json' with { type: 'json' };
import amharicPreferences from '../packages/shared/locales/am/preferences.json' with { type: 'json' };
import { fillEssentials, fillGuardian, uniquePerson } from './support/people.ts';
import { expect, expectAccessible, openMenu, type Page, signIn, test } from './support/test.ts';
import { signInAs, signInAsHrHead } from './support/users.ts';

const register = (page: Page) =>
  page.getByRole('button', { name: 'Register', exact: true }).click();

test('a child is registered with a Child Form and gets a Member Number', async ({
  page,
  system,
}) => {
  await system.setClock('2026-12-20T09:00:00Z');
  const hana = uniquePerson('Hana');
  await signInAs(page, 'records_officer');
  await page.goto('/members/new');
  await page.getByLabel('Form', { exact: true }).selectOption('Child Form');
  await expect(page.getByRole('main')).toContainText('For someone from 4 to 17 years old');
  await fillEssentials(page, hana, '1990');
  await page.getByLabel('Old paper ID').fill('WB/0417');
  await expectAccessible(page);
  await register(page);
  await expect(page.getByRole('alert')).toContainText('only for people who were under 18');

  await page.getByRole('group', { name: 'Birth date' }).getByLabel('Year').fill('2008');
  await fillGuardian(page, uniquePerson('Sara'));
  await register(page);

  await expect(page.getByRole('status')).toHaveText(
    /^The Member is registered\. The Member Number is C19\d{4}\.$/,
  );
  const main = page.getByRole('main');
  await expect(main).toContainText(/C19\d{4}\s*Child\s*Active\s*Children/);
  await expect(main).not.toContainText('Learner');
  const memberNumber = /C19\d{4}/.exec((await main.textContent())!)![0];
  await page.getByRole('link', { name: 'Membership' }).click();
  await expect(main).toContainText('Child, since 11 Tahsas 2019 E.C.');
  await expect(main).toContainText('WB/0417');
  await expect(main).toContainText('No Form can be filed for this person now.');
  await expectAccessible(page);

  await page.goto('/members');
  await expect(page.getByRole('row', { name: new RegExp(hana.fatherName) })).toContainText(
    new RegExp(`${memberNumber}.*Children.*Child.*Active`),
  );
  await expectAccessible(page);
});

test('a Learner files a Temporary and then a Permanent Form, and keeps the number', async ({
  page,
  system,
}) => {
  await system.setClock('2026-12-20T09:00:00Z');
  await signInAs(page, 'hr_officer');
  await page.goto('/members/new');
  await fillEssentials(page, uniquePerson('Yonas'), '1990');
  await register(page);
  await page.getByRole('link', { name: 'Membership' }).click();
  const main = page.getByRole('main');
  await expect(main).toContainText('Not a Member yet.');

  const submit = page.getByRole('button', { name: 'File the Form' });
  await page.getByText('File a Form').click();
  await submit.click();
  const which = page.getByLabel('Which Form');
  await expect(which).toBeFocused();
  // An adult may have filed a Child Form long ago.
  await expect(which.getByRole('option')).toHaveText([
    ...['Choose', 'Child Form', 'Temporary Form', 'Permanent Form', 'Honorary Form'],
  ]);
  await which.selectOption('Temporary Form');
  await submit.click();
  await expect(page.getByLabel('Reason for the Temporary Form')).toBeFocused();
  await page
    .getByLabel('Reason for the Temporary Form')
    .selectOption('Comes from another Sunday school');
  await submit.click();
  await expect(page.getByLabel('Former Sunday school')).toBeFocused();
  await expectAccessible(page);
  await page.getByLabel('Former Sunday school').fill('Example Sunday School');
  await page.getByLabel('Reference of the transfer letter').fill('AD/17/2019');
  await submit.click();

  const status = page.getByRole('region', { name: 'Membership' }).getByRole('status');
  await expect(status).toHaveText(/^The Form is filed\. The Member Number is Y19\d{4}\.$/);
  const memberNumber = /Y19\d{4}/.exec((await status.textContent())!)![0];
  await expect(main).toContainText('Probation, since 11 Tahsas 2019 E.C.');
  await expect(main).toContainText('10 Megabit 2019 E.C. (Probation lasts until');
  await expect(page.getByRole('table', { name: 'Filed Forms' })).toContainText(
    /Temporary Form.*Former Sunday school: Example Sunday School/,
  );

  // Now only the Permanent Form is left. A deacon without proof is not taken for a layman.
  await page.getByText('File a Form').click();
  await expect(which).toHaveValue('permanent');
  await submit.click();
  const verified = page.getByLabel('I have seen proof that Year 2 is completed');
  await expect(verified).toBeFocused();
  await expect(verified).toHaveAccessibleDescription('This is required for the Form');
  await expectAccessible(page);
  await verified.check();
  await page.getByLabel('The person has signed the believer declaration').check();
  await page.getByLabel('The person has accepted the bylaws').check();
  await page.getByLabel('Is clergy or a deacon').check();
  await submit.click();
  await expect(page.getByLabel('Proof of church education')).toBeFocused();
  await page.getByLabel('Is clergy or a deacon').uncheck();
  await submit.click();

  await expect(status).toHaveText(`The Form is filed. The Member Number is ${memberNumber}.`);
  await expect(main).toContainText('Regular, since 11 Tahsas 2019 E.C.');
  await expect(main).toContainText('Probation, from 11 Tahsas 2019 E.C. to 10 Megabit 2019 E.C.');
  await openMenu(page);
  await page.getByRole('radio', { name: amharicPreferences.languageName }).click();
  await expect(main).toContainText(amharic.categories.regular);
  await expect(main).toContainText(amharic.forms.permanent);
  await expectAccessible(page);
});

test('a System Administrator chooses how future Member Numbers are written', async ({
  page,
  system,
}) => {
  await system.setClock('2026-12-20T09:00:00Z');
  await signIn(page);
  await (await openMenu(page)).getByRole('link', { name: 'Member Number format' }).click();
  const main = page.getByRole('main');
  await expect(main).toContainText('C190001');
  await page.getByLabel('Between the year and the count').selectOption('A hyphen');
  await page.getByLabel('Digits of the count').selectOption({ index: 1 });
  await expect(main).toContainText('C19-00001');
  await expectAccessible(page);
  const save = page.getByRole('button', { name: 'Save' });
  try {
    await save.click();
    await expect(page.getByRole('status')).toHaveText(/./);
    await page.reload();
    await expect(main).toContainText('C19-00001');
  } finally {
    // The other tests of this worker expect the format of the spec.
    await page.getByLabel('Between the year and the count').selectOption('Nothing');
    await page.getByLabel('Digits of the count').selectOption({ index: 0 });
    await save.click();
    await expect(page.getByRole('status')).toHaveText(/./);
  }
});

test('an old Form counts from the date on the paper, which an HR Head compares later', async ({
  page,
  system,
}) => {
  await system.setClock('2026-12-20T09:00:00Z');
  const yonas = uniquePerson('Yonas');
  await signInAs(page, 'records_officer');
  await page.goto('/members/new');
  await page.getByLabel('Form', { exact: true }).selectOption('Permanent Form');
  await fillEssentials(page, yonas, '1990');
  await page.getByLabel('I have seen proof that Year 2 is completed').check();
  await page.getByLabel('The person has signed the believer declaration').check();
  await page.getByLabel('The person has accepted the bylaws').check();
  const paper = page.getByRole('group', { name: 'Date on the paper' });
  await expect(paper.getByLabel('Year')).toHaveValue('2019');
  await paper.getByLabel('Year').fill('');
  await register(page);
  await expect(paper).toContainText('Fill in every part of the date');
  await paper.getByLabel('Year').fill('2017');
  // An old Form can be filed without its proof. What was ticked before is not lost.
  const proof = page.getByLabel('Proof that Year 2 is completed');
  await expect(proof).toHaveValue('true');
  await proof.selectOption('');
  await register(page);
  await expect(proof).toBeFocused();
  await proof.selectOption('It is missing');
  await expectAccessible(page);
  await register(page);

  await expect(page.getByRole('status')).toHaveText(/The Member Number is Y17\d{4}\.$/);
  const main = page.getByRole('main');
  await page.getByRole('link', { name: 'Membership' }).click();
  await expect(main).toContainText('Regular, since 11 Tahsas 2017 E.C.');
  await expect(main).toContainText('Completion not verified');

  await signInAsHrHead(page);
  await page.goto('/follow-up/old-dates');
  const name = Object.values(yonas).join(' ');
  const row = page.getByRole('row', { name });
  await expect(row).toContainText('Permanent Form: 11 Tahsas 2017 E.C.');
  await expectAccessible(page);
  await row.getByRole('button', { name: `Permanent Form: date is right, ${name}` }).click();
  await expect(page.getByText(`Permanent Form of ${name}: the date is right.`)).toBeVisible();
  await expect(row).toHaveCount(0);
});

test('an HR Officer records that a Learner has left, and that they are back', async ({
  page,
  system,
}) => {
  await system.setClock('2026-12-20T09:00:00Z');
  const yonas = uniquePerson('Yonas');
  await signInAs(page, 'hr_officer');
  await page.goto('/members/new');
  await fillEssentials(page, yonas, '1990');
  await register(page);
  await page.getByRole('link', { name: 'Membership' }).click();
  await system.setClock('2026-12-27T09:00:00Z');
  await page.reload();
  const main = page.getByRole('main');
  const title = 'Record that this Learner leaves or comes back';
  const save = page.getByRole('button', { name: 'Record it' });
  const what = page.getByLabel('What to record');
  await page.getByText(title).click();
  await save.click();
  await expect(what).toBeFocused();
  await expect(page.getByText('Choose what to record')).toBeVisible();
  await what.selectOption('Has left the school');
  await expectAccessible(page);
  await page
    .getByRole('group', { name: 'First day away' })
    .getByLabel('Day', { exact: true })
    .fill('14');
  await page.getByLabel('Reason').fill('Moved to Adama');
  await save.click();

  const tab = page.getByRole('region', { name: 'Membership' });
  await expect(tab.getByRole('status')).toHaveText('It is recorded.');
  await expect(main).toContainText('Former Learner');
  await expect(main).toContainText('It is on record that this Learner has left or died.');
  const history = page.getByRole('table', { name: 'Left and came back' });
  await expect(history).toContainText('Left the school');
  await expect(history).toContainText('14 Tahsas 2019 E.C.');
  await expect(history).toContainText('Reason: Moved to Adama');
  await expectAccessible(page);

  await page.getByText(title).click();
  await what.selectOption('Is back');
  await page.getByLabel('Reason').fill('Studies here again');
  await save.click();
  await expect(history).toContainText('17 Tahsas 2019 E.C.');
  await expect(history).toContainText('Back because: Studies here again');
  await expect(main).not.toContainText('Former Learner');
  await openMenu(page);
  await page.getByRole('radio', { name: amharicPreferences.languageName }).click();
  await expect(main).toContainText(amharic.departures.history);
  await expectAccessible(page);
});
