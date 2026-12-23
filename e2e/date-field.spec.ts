import { join } from 'node:path';
import type { Page } from '@playwright/test';
import { preview } from 'vite';
import amharic from '../packages/shared/locales/am/calendar.json' with { type: 'json' };
import amharicNames from '../packages/shared/locales/am/preferences.json' with { type: 'json' };
import { expect, expectAccessible, test as base } from './support/test.ts';

/** The date field on the gallery page, which the application does not contain. Today is 11 Tahsas 2019. */
const test = base.extend<object, { gallery: string }>({
  gallery: [
    // eslint-disable-next-line no-empty-pattern
    async ({}, use) => {
      const web = await preview({
        root: join(import.meta.dirname, '../apps/web/gallery'),
        configFile: false,
        logLevel: 'error',
        preview: { host: 'localhost', port: 0 },
      });
      await use(web.resolvedUrls!.local[0]!);
      await web.close();
    },
    { scope: 'worker' },
  ],
  baseURL: ({ gallery }, use) => use(gallery),
});

test.beforeEach(({ page }) => page.goto('/'));

const field = (page: Page, label: string) => page.getByRole('group', { name: label, exact: true });
const value = (page: Page, label: string) => page.getByLabel(`${label}, value`, { exact: true });
const shown = (page: Page, label: string) => page.getByLabel(`${label}, shown`, { exact: true });

test('a full Ethiopian date is typed as on paper and kept as Gregorian', async ({ page }) => {
  const start = field(page, 'Start date');
  await expect(start).toHaveAccessibleDescription('Ethiopian calendar.');
  // Where only a full date will do, nothing else is offered.
  await expect(start.getByLabel('How much is known')).toHaveCount(0);

  await start.getByLabel('Day').fill('17');
  await start.getByLabel('Month').selectOption('2 – Tikimt');
  await start.getByLabel('Year').fill('2019');

  await expect(value(page, 'Start date')).toHaveText('{"date":"2026-10-27","precision":"day"}');
  await expect(shown(page, 'Start date')).toHaveText('17 Tikimt 2019 E.C.');
  await expectAccessible(page);
});

test('a birth date can be a month, a year or an estimated age, marked approximate', async ({
  page,
}) => {
  const birth = field(page, 'Birth date');
  const precision = birth.getByLabel('How much is known');
  await expect(birth).not.toContainText('approximate');

  await precision.selectOption('Month and year');
  await birth.getByLabel('Month').selectOption('13 – Pagume');
  await birth.getByLabel('Year').fill('2000');
  await expect(birth.getByLabel('Day')).toHaveCount(0);
  await expect(birth).toContainText('This will be marked as approximate.');
  await expect(value(page, 'Birth date')).toHaveText('{"date":"2008-09-08","precision":"month"}');
  await expect(shown(page, 'Birth date')).toHaveText('Pagume 2000 E.C. (approximate)');

  // What was typed stays when it is still needed.
  await precision.selectOption('Year only');
  await expect(value(page, 'Birth date')).toHaveText('{"date":"2008-03-10","precision":"year"}');
  await expect(shown(page, 'Birth date')).toHaveText('2000 E.C. (approximate)');

  await precision.selectOption('Estimated age');
  await birth.getByLabel('Age in years').fill('20');
  await expect(value(page, 'Birth date')).toHaveText('{"date":"2006-06-21","precision":"age"}');
  await expect(shown(page, 'Birth date')).toHaveText('1998 E.C. (approximate)');
  await expectAccessible(page);
});

test('a date that does not exist is explained once the user leaves the field', async ({ page }) => {
  const start = field(page, 'Start date');
  await start.getByLabel('Day').fill('6');
  await start.getByLabel('Month').selectOption('13 – Pagume');
  await expect(start).not.toContainText('Fill in every part');
  await start.getByLabel('Year').fill('2018');
  await expect(value(page, 'Start date')).toHaveText('"invalid"');
  await start.getByLabel('Year').blur();

  await expect(start.getByLabel('Day')).toHaveAccessibleDescription('Pagume 2018 has only 5 days.');
  await expectAccessible(page);

  await start.getByLabel('Year').fill('2019');
  await expect(start.getByLabel('Day')).toHaveAccessibleDescription('');
  await expect(value(page, 'Start date')).toHaveText('{"date":"2027-09-11","precision":"day"}');

  await start.getByLabel('Year').fill('19');
  await expect(start.getByLabel('Year')).toHaveAccessibleDescription(
    'Enter a year from 1800 to 2200.',
  );
});

test('a form points to a missing or unfinished date instead of sending it', async ({ page }) => {
  const birth = field(page, 'Birth date');
  await page.getByRole('button', { name: 'Register' }).click();
  await expect(birth.getByLabel('Day')).toBeFocused();
  await expect(birth.getByLabel('Day')).toHaveAccessibleDescription('Enter the birth date');

  await birth.getByLabel('Day').fill('12');
  await page.keyboard.press('Enter');
  await expect(birth.getByLabel('Day')).toHaveAccessibleDescription(
    'Fill in every part of the date, using digits.',
  );
  await expect(page.getByLabel('Sent')).toBeEmpty();

  await birth.getByLabel('Month').selectOption('1 – Meskerem');
  await birth.getByLabel('Year').fill('2000');
  await page.keyboard.press('Enter');
  await expect(page.getByLabel('Sent')).toHaveText('{"date":"2007-09-23","precision":"day"}');
});

test('a button below the field works however long it is pressed', async ({ page }) => {
  const birth = field(page, 'Birth date');
  const register = page.getByRole('button', { name: 'Register' });
  await birth.getByLabel('Day').fill('12');
  const { x, y, width, height } = (await register.boundingBox())!;

  // Pressing leaves the field, whose explanation would push the button away from under the mouse.
  await page.mouse.move(x + width / 2, y + height - 3);
  await page.mouse.down();
  await page.waitForTimeout(700);
  await expect(birth).not.toContainText('Fill in every part');
  await page.mouse.up();

  await expect(birth.getByLabel('Day')).toBeFocused();
  await expect(birth.getByLabel('Day')).toHaveAccessibleDescription(
    'Fill in every part of the date, using digits.',
  );
});

test('a button below the field works when it is tapped', async ({ page, hasTouch }) => {
  test.skip(!hasTouch, 'Only a phone is tapped');
  const birth = field(page, 'Birth date');
  await birth.getByLabel('Day').fill('12');

  await page.getByRole('button', { name: 'Register' }).tap({ position: { x: 20, y: 40 } });

  await expect(birth.getByLabel('Day')).toBeFocused();
  await expect(birth).toContainText('Fill in every part of the date, using digits.');
});

test('an explanation is announced when it appears', async ({ page }) => {
  const start = field(page, 'Start date');
  // Screen readers announce what changes in a place that they already know.
  const announced = start.locator('[aria-live="polite"]');
  await expect(announced).toHaveCount(1);
  await expect(announced).toBeEmpty();

  await start.getByLabel('Day').fill('12');
  await start.getByLabel('Day').blur();

  await expect(announced).toHaveText('Fill in every part of the date, using digits.');
});

test('changing the calendar changes how a date is typed, never the date', async ({ page }) => {
  const stored = field(page, 'Stored birth date');
  const start = field(page, 'Start date');
  const unchanged = '{"date":"2008-03-10","precision":"year"}';
  await expect(stored.getByLabel('Year')).toHaveValue('2000');
  await start.getByLabel('Day').fill('17');
  await start.getByLabel('Month').selectOption('2 – Tikimt');

  await page.getByRole('radio', { name: 'gregorian' }).click();
  await expect(stored).toHaveAccessibleDescription(
    'Gregorian calendar. This will be marked as approximate.',
  );
  await expect(stored.getByLabel('Year')).toHaveValue('2008');
  await expect(value(page, 'Stored birth date')).toHaveText(unchanged);
  await expect(shown(page, 'Stored birth date')).toHaveText('2008 G.C. (approximate)');

  // A date that is half typed stays in the calendar it was begun in, and then follows.
  await expect(start).toHaveAccessibleDescription('Ethiopian calendar.');
  await start.getByLabel('Year').fill('2019');
  await start.getByLabel('Year').blur();
  await expect(start).toHaveAccessibleDescription('Gregorian calendar.');
  await expect(start.getByLabel('Day')).toHaveValue('27');
  await expect(start.getByLabel('Month')).toHaveValue('10');
  await expect(start.getByLabel('Year')).toHaveValue('2026');

  await page.getByRole('radio', { name: 'ethiopian' }).click();
  await expect(stored.getByLabel('Year')).toHaveValue('2000');
  await expect(value(page, 'Stored birth date')).toHaveText(unchanged);
});

test('the field speaks Amharic', async ({ page }) => {
  await page.getByRole('radio', { name: amharicNames.languageName }).click();

  const start = field(page, 'Start date');
  await expect(start).toHaveAccessibleDescription(amharic.field.typedIn.ethiopian);
  await start.getByLabel(amharic.field.day).fill('17');
  await start
    .getByLabel(amharic.field.month)
    .selectOption({ label: `2 – ${amharic.ethiopian.months[2]}` });
  await start.getByLabel(amharic.field.year).fill('2019');

  await expect(shown(page, 'Start date')).toContainText(amharic.ethiopian.months[2]);
  await expectAccessible(page);
});
