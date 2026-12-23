import { readFileSync } from 'node:fs';
import { nameOf } from '@wbssms/shared/settings';
import { expect } from 'vitest';
import { test } from '../support/test.ts';

type Texts = { [key: string]: string | Texts };
const locales = new URL('../../../../packages/shared/locales/', import.meta.url);
const read = (language: string) =>
  JSON.parse(readFileSync(new URL(`${language}/settings.json`, locales), 'utf8')) as Texts;
const texts = { en: read('en'), am: read('am') };

/** Answers like i18next for a user whose language is Amharic. */
function amharic(key: string, { lng = 'am' }: Record<string, string | number>): string {
  const path = key.replace('settings:', '').split('.');
  const found = path.reduce<string | Texts | undefined>(
    (value, part) => (typeof value === 'object' ? value[part] : undefined),
    texts[lng as 'en' | 'am'],
  );
  return typeof found === 'string' ? found : `missing: ${key}`;
}

test('every name the school starts with is in English and has a translation', async ({
  system,
}) => {
  const almaz = await system.signInAsAdministrator();
  const { items: sections } = (await almaz.get('/api/sections')).body;
  const { items: units } = (await almaz.get('/api/organization/units')).body;
  const { lists } = (await almaz.get('/api/lists')).body;

  const named = [
    ...sections.map((section: object) => ({ texts: 'sections', ...section })),
    ...units.map((unit: object) => ({ texts: 'units', ...unit })),
    ...Object.entries(lists as Record<string, object[]>).flatMap(([list, items]) =>
      items.map((item) => ({ texts: `items.${list}`, ...item })),
    ),
  ];

  expect(named.length).toBeGreaterThan(75);
  for (const { texts: place, ...item } of named) {
    expect(item.name).not.toMatch(/\p{Script=Ethiopic}/u);
    // An English answer means that the name differs from the one in the translation files.
    expect(nameOf(amharic, place, item), item.name).toMatch(/\p{Script=Ethiopic}/u);
  }
});

test('a name that was changed or added is shown as it was typed', () => {
  expect(nameOf(amharic, 'sections', { code: 'youth', name: 'Young people' })).toBe('Young people');
  expect(nameOf(amharic, 'items.skills', { code: null, name: 'Weaving' })).toBe('Weaving');
});
