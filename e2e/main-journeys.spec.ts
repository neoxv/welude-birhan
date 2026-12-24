import { fullName } from '@wbssms/shared/people';
import { pictureOfCard } from '../apps/api/test/support/read-cards.ts';
import { peopleFile, REGULAR_ROW, YONAS_ROW } from '../apps/api/test/support/spreadsheets.ts';
import amharicPreferences from '../packages/shared/locales/am/preferences.json' with { type: 'json' };
import amharic from '../packages/shared/locales/am/attendance.json' with { type: 'json' };
import { hold, installCamera } from './support/camera.ts';
import { fillEssentials, fillGuardian, uniquePerson } from './support/people.ts';
import { expect, expectAccessible, openMenu, test, uniqueName } from './support/test.ts';
import { signInAs } from './support/users.ts';

/** The main journeys one after the other, with the pages alone, as two officers would do them. */
test('from the register and the import to a Session that is scanned, closed and read in Amharic', async ({
  page,
  system,
}) => {
  test.setTimeout(90_000);
  await system.setClock('2026-12-20T05:50:00Z');
  await installCamera(page);
  await signInAs(page, 'records_officer');
  const open = async (item: string) =>
    (await openMenu(page)).getByRole('link', { name: item, exact: true }).click();
  const [hana, imported, abel] = [
    uniquePerson('Hana'),
    uniquePerson('Meron'),
    uniquePerson('Abel'),
  ] as const;

  // Registers a child, and is asked about a second one who sounds the same.
  const register = async (names: typeof hana) => {
    await open('Register of people');
    await page.getByRole('link', { name: 'Register a person' }).click();
    await fillEssentials(page, names, '2008');
    await fillGuardian(page, { ...names, givenName: 'Sara' }, '0933 00 00 01');
    await page.getByRole('button', { name: 'Register', exact: true }).click();
  };
  await register(hana);
  await expect(page.getByRole('heading', { level: 1, name: fullName(hana) })).toBeVisible();
  const id = new URL(page.url()).pathname.split('/')[2]!;
  await register({ ...hana, givenName: 'Hanna' });
  await expect(page.getByRole('heading', { name: 'Is this the same person?' })).toBeFocused();
  await page.getByRole('button', { name: `Same person as ${fullName(hana)}` }).click();
  await expect(page).toHaveURL(new RegExp(`/members/${id}$`));

  // Imports two people from a file.
  await open('Import people');
  await page.getByLabel('Filled-in template').setInputFiles({
    name: 'example.xlsx',
    mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    buffer: Buffer.from(
      peopleFile({ ...REGULAR_ROW, ...imported }, { ...YONAS_ROW, ...abel, phone: '0944000001' }),
    ),
  });
  await page.getByRole('button', { name: 'Check the file' }).click();
  await page.getByRole('button', { name: 'Choose all 2 ready rows' }).click();
  await page.getByRole('button', { name: 'Enter into the register' }).click();
  await page.getByRole('button', { name: 'Enter 2 rows' }).click();
  await expect(page.getByText('2 newly registered, 0 on record already')).toBeVisible();

  const sheet = await page.request.post('/api/cards/print', { data: { personIds: [id] } });
  await openMenu(page);
  await page.getByRole('button', { name: 'Sign out' }).click();
  await expect(page.getByRole('heading', { name: 'Sign in' })).toBeVisible();

  // An HR Officer sets up a Session, opens it, scans the card of the child and closes it.
  await signInAs(page, 'hr_officer');
  const program = uniqueName('Liturgy');
  await open('Programs');
  await page.getByLabel('Name', { exact: true }).fill(program);
  await page.getByRole('radio', { name: 'For chosen Sections' }).click();
  await page.getByRole('checkbox', { name: 'Children' }).check();
  await page.getByRole('checkbox', { name: 'Youth' }).check();
  await page.getByRole('button', { name: 'Create the Program' }).click();
  await expect(page.getByRole('status')).toHaveText(`${program} is created.`);
  await open('Sessions');
  await page.getByRole('link', { name: 'Set up Sessions' }).click();
  // The list of Sessions has a field with the name of the next one too.
  await expect(page.getByRole('heading', { name: 'Set up Sessions' })).toBeVisible();
  await page.getByLabel('Program').selectOption(program);
  await page.getByLabel('Time').fill('09:00');
  await page.getByLabel('Place').fill('Main hall');
  await page.getByRole('button', { name: 'Set up' }).click();
  await expect(page.getByRole('status').first()).toHaveText('1 Session is set up.');
  await page.getByLabel('Program').selectOption(program);
  // By its row: until the list has followed the filter, other Programs have a Session at this time.
  const row = page.getByRole('row', { name: new RegExp(program) });
  await row.getByRole('link', { name: '11 Tahsas 2019 E.C., 09:00' }).click();
  await page.getByRole('button', { name: 'Open the Session' }).click();
  await expect(page.getByRole('table', { name: 'Not here yet' })).toContainText(fullName(hana));
  await page.getByRole('link', { name: 'Scan cards' }).click();
  await page.getByRole('button', { name: 'Start scanning' }).click();
  await expect(page.getByText('Show a card.')).toBeVisible();
  await hold(page, await pictureOfCard(await sheet.body()));
  await expect(page.getByText(fullName(hana)).first()).toBeVisible();
  await page.goBack();
  const here = page.getByRole('table', { name: 'Here', exact: true });
  await expect(here).toContainText(fullName(hana));
  await expect(here).not.toContainText(fullName(abel));
  await system.setClock('2026-12-20T07:30:00Z');
  await page.getByRole('button', { name: 'Close the Session' }).click();
  await page.getByRole('button', { name: 'Close it' }).click();
  await expect(page.getByRole('main')).toContainText('Closed on 11 Tahsas 2019 E.C.');
  await expect(page.getByRole('main')).toContainText(fullName(abel));

  // Reads the same Session in Amharic, and finds it so at the next visit.
  await openMenu(page);
  await page.getByRole('radio', { name: amharicPreferences.languageName }).click();
  await expect(page.locator('html')).toHaveAttribute('lang', 'am');
  await expect(page.getByRole('main')).toContainText(amharic.statuses.present);
  await expect(page.getByRole('main')).toContainText(amharic.statuses.absent);
  await page.reload();
  await expect(page.locator('html')).toHaveAttribute('lang', 'am');
  await expect(page.getByRole('main')).toContainText(amharic.statuses.absent);
  await expectAccessible(page);
});
