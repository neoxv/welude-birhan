import { readFile } from 'node:fs/promises';
import {
  HANA_ROW,
  peopleFile,
  REGULAR_ROW,
  workbook,
  YONAS_ROW,
} from '../apps/api/test/support/spreadsheets.ts';
import amharic from '../packages/shared/locales/am/import.json' with { type: 'json' };
import amharicPreferences from '../packages/shared/locales/am/preferences.json' with { type: 'json' };
import { uniquePerson } from './support/people.ts';
import { expect, expectAccessible, openMenu, type Page, test } from './support/test.ts';
import { signInAs } from './support/users.ts';

const XLSX = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

async function choose(page: Page, name: string, file: Uint8Array) {
  const input = page.getByLabel('Filled-in template');
  await input.setInputFiles({ name, mimeType: XLSX, buffer: Buffer.from(file) });
}

test('an officer checks a file, sees what to correct and gets the original back', async ({
  page,
  system,
}) => {
  await system.setClock('2026-12-20T09:00:00Z');
  await signInAs(page, 'records_officer');
  await (await openMenu(page)).getByRole('link', { name: 'Import people' }).click();
  await expect(page.getByRole('heading', { name: 'Checked files' })).toBeVisible();
  const current = (await openMenu(page)).locator('[aria-current=page]');
  await expect(current).toHaveText(['Import people']);
  // The user is linked to nobody, so a row about themselves would not go back.
  await expect(page.getByText('Your account is not linked to a person')).toBeVisible();
  await expectAccessible(page);

  const saving = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Download the template' }).click();
  expect((await saving).suggestedFilename()).toBe('import-template.xlsx');

  const check = page.getByRole('button', { name: 'Check the file' });
  await check.click();
  await expect(page.getByText('Choose the file first')).toBeVisible();

  await choose(page, 'letter.xlsx', new TextEncoder().encode('A letter'));
  await check.click();
  await expect(page.getByRole('alert')).toContainText('This is not an Excel file');

  await choose(
    page,
    'other.xlsx',
    workbook({
      rows: [
        ['Given name', 'Gender', 'Shoes', "Father's name", 'Birth date (E.C.)'],
        ['Hana', 'Female', '36', 'Dawit', '2000'],
      ],
    }),
  );
  await check.click();
  await expect(page.getByRole('alert')).toContainText('Some headings are not those');
  await expect(page.getByText('Column C has a heading that is not in the template')).toBeVisible();
  await expect(page.getByText("The column “Grandfather's name” is not in the file.")).toBeVisible();
  await expectAccessible(page);

  const [good, child, twice] = [
    uniquePerson('Meron'),
    uniquePerson('Hana'),
    uniquePerson('Yonas'),
  ] as const;
  const file = peopleFile(
    { ...REGULAR_ROW, ...good, completionVerified: 'No' },
    { ...HANA_ROW, ...child, gender: null, birthDate: '31/01/2009' },
    { ...YONAS_ROW, ...twice },
    { ...YONAS_ROW, ...twice },
  );
  const name = `${child.fatherName}.xlsx`;
  await choose(page, name, file);
  await check.click();

  await expect(page.getByRole('heading', { level: 1, name })).toBeVisible();
  await expect(page.getByText('Nothing has entered the register.')).toBeVisible();
  const row = (number: number) =>
    page
      .getByRole('row')
      .filter({ has: page.getByRole('rowheader', { name: String(number), exact: true }) });
  await expect(row(2)).toContainText('Completion not verified.');
  await expect(row(3)).toContainText('Gender: This is needed.');
  await expect(row(3)).toContainText('Birth date (E.C.): The Ethiopian calendar has no such day.');
  await expect(row(5)).toContainText(`May be Yonas ${twice.fatherName} Bekele in row 4`);
  await expectAccessible(page);

  await page.getByRole('link', { name: '1 Errors' }).click();
  await expect(row(2)).toBeHidden();
  await expect(row(3)).toBeVisible();

  const original = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Download the original file' }).click();
  expect(Buffer.compare(await readFile(await (await original).path()), file)).toBe(0);

  await page.getByRole('link', { name: 'All files' }).click();
  // Rows, ready, errors, possible duplicates, committed and by whom.
  const cells = page.getByRole('row').filter({ hasText: name }).getByRole('cell');
  await expect(cells).toHaveText([/11 Tahsas 2019/, /./, '4', '2', '1', '1', '0', '']);
});

test('a person on record is linked, and all of it is there in Amharic', async ({
  page,
  system,
}) => {
  await system.setClock('2026-12-20T09:00:00Z');
  await signInAs(page, 'hr_officer');
  const names = uniquePerson('Abel');
  const registered = await page.request.post('/api/people', {
    data: {
      ...names,
      personal: { gender: 'male', birthDate: { date: '2007-09-12', precision: 'day' } },
      contact: { phones: ['0911234567'] },
    },
  });
  expect(registered.status()).toBe(201);
  const { id } = (await registered.json()) as { id: string };
  await page.goto('/members/import');
  await choose(
    page,
    'one.xlsx',
    peopleFile({ ...YONAS_ROW, ...names }, { ...HANA_ROW, phone: '1' }),
  );
  await page.getByRole('button', { name: 'Check the file' }).click();

  await expect(page.getByRole('link', { name: `Abel ${names.fatherName} Bekele` })).toHaveAttribute(
    'href',
    `/members/${id}`,
  );

  await openMenu(page);
  await page.getByRole('radio', { name: amharicPreferences.languageName }).click();
  const main = page.getByRole('main');
  await expect(main).toContainText(amharic.batch.back);
  await expect(main).toContainText(`${amharic.columns.phone.name} (Phone)`);
  await expect(main).toContainText(amharic.errors.phone_wrong);
  await expectAccessible(page);
});

test('a row says who the guardian was taken to be, and how its dates were understood', async ({
  page,
  system,
}) => {
  await system.setClock('2026-12-20T09:00:00Z');
  await signInAs(page, 'records_officer');
  const child = uniquePerson('Hana');
  const guardian = uniquePerson('Sara');
  const registered = await page.request.post('/api/people', {
    data: {
      ...child,
      personal: { gender: 'female', birthDate: { date: '2016-10-01', precision: 'day' } },
      contact: { phones: [] },
      family: { guardian: { relative: { kind: 'new', ...guardian, phones: ['0933000001'] } } },
    },
  });
  expect(registered.status()).toBe(201);
  const brother = {
    ...HANA_ROW,
    ...child,
    ...{ givenName: 'Samuel', guardianGivenName: guardian.givenName },
    guardianFatherName: guardian.fatherName,
    guardianGrandfatherName: guardian.grandfatherName,
  };
  await page.goto('/members/import');
  await choose(
    page,
    'family.xlsx',
    peopleFile(brother, { ...brother, givenName: 'Lidya', birthDate: '12/09/2020' }),
  );
  await page.getByRole('button', { name: 'Check the file' }).click();

  const row = (number: number) =>
    page
      .getByRole('row')
      .filter({ has: page.getByRole('rowheader', { name: String(number), exact: true }) });
  await expect(row(2)).toContainText('Ready');
  const name = `${guardian.givenName} ${guardian.fatherName} ${guardian.grandfatherName}`;
  await expect(row(2)).toContainText(
    `The guardian was taken to be ${name}, who is in the register.`,
  );
  await expect(row(2).getByRole('link', { name })).toBeVisible();
  await expect(row(2)).toContainText(
    'Birth date (E.C.): 21 Meskerem 2009 E.C., which is 1 October 2016 G.C.',
  );
  await expect(row(3)).toContainText(
    'only as the Gregorian date 12 September 2020 G.C., which is 2 Meskerem 2013 E.C. in the Ethiopian calendar.',
  );
  await expectAccessible(page);
});

test('an officer decides about a possible duplicate and commits the rows they choose', async ({
  page,
  system,
}) => {
  await system.setClock('2026-12-20T09:00:00Z');
  await signInAs(page, 'records_officer');
  const [member, child, known] = [
    uniquePerson('Meron'),
    uniquePerson('Hana'),
    uniquePerson('Yonas'),
  ] as const;
  const registered = await page.request.post('/api/people', {
    data: {
      ...known,
      personal: { gender: 'male', birthDate: { date: '2007-09-12', precision: 'day' } },
      contact: { phones: ['0911234567'] },
    },
  });
  expect(registered.status()).toBe(201);
  const guardian = uniquePerson('Sara');
  await page.goto('/members/import');
  const name = `${member.fatherName}.xlsx`;
  await choose(
    page,
    name,
    peopleFile(
      { ...REGULAR_ROW, ...member },
      {
        ...{ ...HANA_ROW, ...child, guardianFatherName: guardian.fatherName },
        guardianGrandfatherName: guardian.grandfatherName,
      },
      { ...YONAS_ROW, ...known },
      { ...YONAS_ROW, ...uniquePerson('Abel'), phone: '1' },
    ),
  );
  await page.getByRole('button', { name: 'Check the file' }).click();
  const row = (number: number) =>
    page
      .getByRole('row')
      .filter({ has: page.getByRole('rowheader', { name: String(number), exact: true }) });
  await page.getByRole('checkbox', { name: 'Choose row 2' }).check();
  await expect(page.getByText('1 row chosen')).toBeVisible();

  await page.getByRole('link', { name: 'Decide about row 4' }).click();
  await expect(page.getByRole('heading', { name: /^Row 4: Yonas/ })).toBeFocused();
  const question = page.getByRole('article');
  await expect(question).toContainText('nobody is added and nothing on record changes');
  await expectAccessible(page);
  await question.getByText('Same person', { exact: true }).click();
  await page.getByRole('button', { name: 'Save' }).click();
  await expect(row(4)).toContainText('Decided: the same person.');

  // What was chosen before is still chosen.
  await page.getByRole('checkbox', { name: 'Choose row 4' }).check();
  await expect(page.getByText('2 rows chosen')).toBeVisible();
  await page.getByRole('button', { name: 'Enter into the register' }).click();
  await expect(page.getByText('This cannot be undone.')).toBeVisible();
  await expectAccessible(page);
  await page.getByRole('button', { name: 'Enter 2 rows' }).click();
  await expect(
    page.getByText('1 newly registered, 1 on record already, 0 guardians added.'),
  ).toBeVisible();
  await expect(row(2)).toContainText('In the register');
  await expect(row(3)).toContainText('Ready');
  await expect(row(5)).toContainText('Error');
  await expect(page.getByRole('table', { name: 'Commits' }).getByRole('row')).toHaveCount(2);
  await expectAccessible(page);

  await row(2)
    .getByRole('link', { name: `Meron ${member.fatherName}` })
    .click();
  await expect(page.getByRole('main')).toContainText('Regular');
  await expect(page.getByRole('main')).toContainText(`Row 2 of ${name}, committed on`);
  await page.getByRole('link', { name }).click();
  await expect(page.getByRole('heading', { level: 1, name })).toBeVisible();

  await openMenu(page);
  await page.getByRole('radio', { name: amharicPreferences.languageName }).click();
  await expect(page.getByRole('main')).toContainText(amharic.commits.title);
  await expect(page.getByRole('main')).toContainText(amharic.rowStates.committed);
  await expectAccessible(page);
});

test('an answer that is lost can be asked for again, and nobody is added twice', async ({
  page,
  system,
}) => {
  await system.setClock('2026-12-20T09:00:00Z');
  await signInAs(page, 'records_officer');
  await page.goto('/members/import');
  await choose(page, 'lost.xlsx', peopleFile({ ...YONAS_ROW, ...uniquePerson('Yonas') }));
  await page.getByRole('button', { name: 'Check the file' }).click();
  await page.getByRole('button', { name: 'Choose all 1 ready rows' }).click();
  await page.getByRole('button', { name: 'Enter into the register' }).click();
  // The rows enter the register, but the connection is gone before the answer comes.
  await page.route(
    '**/commits',
    async (route) => {
      await route.fetch();
      await route.abort();
    },
    { times: 1 },
  );
  await page.getByRole('button', { name: 'Enter 1 row' }).click();

  await expect(page.getByText('The rows show whether they entered the register')).toBeVisible();
  await expect(page.getByRole('table', { name: 'Commits' }).getByRole('row')).toHaveCount(2);
});

test('a row that no longer fits comes back with the reason, and can be tried again', async ({
  page,
  system,
}) => {
  await system.setClock('2026-12-20T09:00:00Z');
  await signInAs(page, 'records_officer');
  await page.goto('/members/import');
  const yonas = uniquePerson('Yonas');
  await choose(page, 'late.xlsx', peopleFile({ ...YONAS_ROW, ...yonas }));
  await page.getByRole('button', { name: 'Check the file' }).click();
  await page.getByRole('button', { name: 'Choose all 1 ready rows' }).click();
  // Someone registers him after the check.
  const registered = await page.request.post('/api/people', {
    data: {
      ...yonas,
      personal: { gender: 'male', birthDate: { date: '2007-09-12', precision: 'day' } },
      contact: { phones: ['0911234567'] },
    },
  });
  expect(registered.status()).toBe(201);
  await page.getByRole('button', { name: 'Enter into the register' }).click();
  await page.getByRole('button', { name: 'Enter 1 row' }).click();

  await expect(page.getByText('Sent back, because they do not fit any more: 1.')).toBeVisible();
  await expect(page.getByText('No row has entered the register.')).toBeVisible();
  await page.getByRole('link', { name: 'Decide about row 2' }).click();
  await page.getByRole('article').getByText('Same person', { exact: true }).click();
  await page.getByRole('button', { name: 'Save' }).click();
  await page.getByRole('button', { name: 'Choose all 1 ready rows' }).click();
  await page.getByRole('button', { name: 'Enter into the register' }).click();
  await page.getByRole('button', { name: 'Enter 1 row' }).click();
  await expect(page.getByText('0 newly registered, 1 on record already')).toBeVisible();
});

test('an Auditor sees from which file and row an imported person came', async ({
  page,
  system,
}) => {
  await system.setClock('2026-12-20T09:00:00Z');
  await signInAs(page, 'records_officer');
  await page.goto('/members/import');
  const yonas = uniquePerson('Yonas');
  await choose(page, 'traced.xlsx', peopleFile({ ...YONAS_ROW, ...yonas }));
  await page.getByRole('button', { name: 'Check the file' }).click();
  await page.getByRole('button', { name: 'Choose all 1 ready rows' }).click();
  await page.getByRole('button', { name: 'Enter into the register' }).click();
  await page.getByRole('button', { name: 'Enter 1 row' }).click();
  await page.getByRole('link', { name: `Yonas ${yonas.fatherName}` }).click();
  await expect(page.getByRole('main')).toContainText('Row 2 of traced.xlsx');
  const personId = new URL(page.url()).pathname.split('/')[2]!;

  await signInAs(page, 'auditor');
  await page.goto(`/audit?person=${personId}`);
  await page
    .getByRole('row', { name: /Person imported/ })
    .getByRole('link')
    .click();

  const entry = page.getByRole('complementary', { name: 'The open entry' });
  await expect(entry).toContainText('Row 2 of traced.xlsx, committed on');
  // They may not open the file.
  await expect(entry.getByRole('link', { name: 'traced.xlsx' })).toHaveCount(0);
  await expectAccessible(page);
});

test('an HR Officer sees the rows, but does not commit them', async ({ page, system }) => {
  await system.setClock('2026-12-20T09:00:00Z');
  await signInAs(page, 'hr_officer');
  await page.goto('/members/import');
  await choose(page, 'look.xlsx', peopleFile({ ...YONAS_ROW, ...uniquePerson('Yonas') }));
  await page.getByRole('button', { name: 'Check the file' }).click();
  await expect(page.getByRole('cell', { name: 'Ready', exact: true })).toBeVisible();
  await expect(page.getByRole('checkbox')).toHaveCount(0);
  await expect(page.getByRole('button', { name: /Choose all/ })).toBeHidden();
});

test('nobody else sees the import', async ({ page }) => {
  await signInAs(page, 'hr_head');
  await expect((await openMenu(page)).getByRole('link', { name: 'Import people' })).toBeHidden();
  await page.goto('/members/import');
  await expect(page.getByRole('heading', { name: 'Checked files' })).toBeHidden();
});

test('two rows of one person that contradict each other come back, and one is left out', async ({
  page,
  system,
}) => {
  await system.setClock('2026-12-20T09:00:00Z');
  await signInAs(page, 'records_officer');
  await page.goto('/members/import');
  const meron = uniquePerson('Meron');
  const died = { status: 'Terminated', statusSince: '2018', terminationReason: 'Death' };
  const twice = peopleFile({ ...REGULAR_ROW, ...meron }, { ...REGULAR_ROW, ...meron, ...died });
  await choose(page, 'twice.xlsx', twice);
  await page.getByRole('button', { name: 'Check the file' }).click();
  await page.getByRole('link', { name: 'Decide about row 3' }).click();
  const question = page.getByRole('article');
  await expect(question).toContainText('different things about the Membership are sent back');
  await question.getByText('Same person', { exact: true }).click();
  await page.getByRole('button', { name: 'Save' }).click();
  await page.getByRole('button', { name: 'Choose all 2 ready rows' }).click();
  await page.getByRole('button', { name: 'Enter into the register' }).click();
  await page.getByRole('button', { name: 'Enter 2 rows' }).click();

  await expect(page.getByText('Sent back, because they do not fit any more: 2.')).toBeVisible();
  const reason = 'Status: Another row of the same person says something else here';
  await expect(page.getByRole('row').filter({ hasText: reason })).toHaveCount(2);
  await expectAccessible(page);
  await page.getByRole('link', { name: 'Decide about row 2' }).click();
  await page.getByRole('button', { name: 'Leave this row out' }).click();
  await page.getByRole('link', { name: 'Decide about row 3' }).click();
  await page.getByRole('article').getByText('Same person', { exact: true }).click();
  await page.getByRole('button', { name: 'Save' }).click();
  await page.getByRole('button', { name: 'Choose all 1 ready rows' }).click();
  await page.getByRole('button', { name: 'Enter into the register' }).click();
  await page.getByRole('button', { name: 'Enter 1 row' }).click();
  await expect(page.getByText('1 newly registered')).toBeVisible();
});

test('a row that comes after another one of the same person says what was not taken over', async ({
  page,
  system,
}) => {
  await system.setClock('2026-12-20T09:00:00Z');
  await signInAs(page, 'records_officer');
  await page.goto('/members/import');
  const [hana, sara] = [uniquePerson('Hana'), uniquePerson('Sara')];
  const row = {
    ...{ ...HANA_ROW, ...hana, guardianFatherName: sara.fatherName },
    guardianGrandfatherName: sara.grandfatherName,
  };
  const consent = { consentMethod: 'On paper', consentDate: '01/03/2019' };
  await choose(page, 'late.xlsx', peopleFile(row, { ...row, ...consent }));
  await page.getByRole('button', { name: 'Check the file' }).click();
  const enter = async () => {
    await page.getByRole('button', { name: 'Choose all 1 ready rows' }).click();
    await page.getByRole('button', { name: 'Enter into the register' }).click();
    await page.getByRole('button', { name: 'Enter 1 row' }).click();
  };
  await enter();
  await expect(page.getByText('1 newly registered')).toBeVisible();

  await page.getByRole('link', { name: 'Decide about row 3' }).click();
  const question = page.getByRole('article');
  const guardian = question.getByRole('row').filter({ hasText: 'Primary guardian' });
  await expect(guardian).toContainText(`Sara ${sara.fatherName}`);
  await question.getByText('Same person', { exact: true }).click();
  await page.getByRole('button', { name: 'Save' }).click();
  await enter();

  await expect(page.getByText('The consent in this row was not taken over.')).toBeVisible();
  await expect(page.getByText('The guardian in this row was not taken over')).toBeHidden();
  await expectAccessible(page);
});
