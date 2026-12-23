import { readdirSync, readFileSync } from 'node:fs';
import type { ReadText } from '@wbssms/shared/calendar';
import { Language } from '@wbssms/shared/preferences';
import i18next, { type Resource } from 'i18next';

const locales = new URL('../../../../packages/shared/locales/', import.meta.url);

const resources: Resource = {};
for (const language of Language.options) {
  const texts: Resource[string] = (resources[language] = {});
  for (const file of readdirSync(new URL(`${language}/`, locales))) {
    texts[file.replace('.json', '')] = JSON.parse(
      readFileSync(new URL(`${language}/${file}`, locales), 'utf8'),
    ) as Resource[string][string];
  }
}

const translations = i18next.createInstance();
await translations.init({
  resources,
  fallbackLng: 'en',
  ns: Object.keys(resources.en ?? {}),
  defaultNS: 'app',
  // The texts go into files such as PDF, not into HTML.
  interpolation: { escapeValue: false },
});

/**
 * Reads the texts of the translation files for something that the API itself writes, such as a card
 * or a report: `textsIn(user.preferences.language)('people:learner', {})`.
 */
export const textsIn = (language: Language): ReadText => translations.getFixedT(language);
