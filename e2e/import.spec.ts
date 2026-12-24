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
  // Rows, ready, errors and possible duplicates.
  const cells = page.getByRole('row').filter({ hasText: name }).getByRole('cell');
  await expect(cells).toHaveText([/11 Tahsas 2019/, /./, '4', '2', '1', '1']);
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

test('nobody else sees the import', async ({ page }) => {
  await signInAs(page, 'hr_head');
  await expect((await openMenu(page)).getByRole('link', { name: 'Import people' })).toBeHidden();
  await page.goto('/members/import');
  await expect(page.getByRole('heading', { name: 'Checked files' })).toBeHidden();
});
