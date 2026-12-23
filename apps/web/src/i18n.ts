import { Language } from '@wbssms/shared/preferences';
import i18next from 'i18next';
import { initReactI18next } from 'react-i18next';

/**
 * Every file in packages/shared/locales/<language>/ is a namespace: `identity.json` holds the texts
 * read with `t('identity:...')`. A new file needs no registration.
 */
const files = import.meta.glob<Record<string, unknown>>(
  '../../../packages/shared/locales/*/*.json',
  { eager: true, import: 'default' },
);

const resources: Record<string, Record<string, Record<string, unknown>>> = {};
for (const [path, texts] of Object.entries(files)) {
  const [language, namespace] = path.replace('.json', '').split('/').slice(-2) as [string, string];
  (resources[language] ??= {})[namespace] = texts;
}

/** Until someone signs in, only this browser can tell which language to use. */
const LAST_LANGUAGE = 'language';

i18next.on('languageChanged', (language) => {
  document.documentElement.lang = language;
  localStorage.setItem(LAST_LANGUAGE, language);
});

void i18next.use(initReactI18next).init({
  resources,
  lng: Language.safeParse(localStorage.getItem(LAST_LANGUAGE)).data ?? 'en',
  fallbackLng: 'en',
  ns: Object.keys(resources.en ?? {}),
  defaultNS: 'app',
  // React already escapes what it shows.
  interpolation: { escapeValue: false },
  saveMissing: true,
  // The browser tests fail when they see this message.
  missingKeyHandler: (_languages, namespace, key) =>
    console.error(`Missing translation: ${namespace}:${key}`),
});

export { i18next };
