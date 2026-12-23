import { queryOptions } from '@tanstack/react-query';
import { Lists, nameOf, Sections } from '@wbssms/shared/settings';
import { useTranslation } from 'react-i18next';
import { request } from './api.ts';

/** Everything below it is read again after a change to the settings. */
export const settingsKey = ['settings'];

/** The Sections with the ages that fit them today. Every signed-in user may read them. */
export const sectionsQuery = queryOptions({
  queryKey: [...settingsKey, 'sections'],
  queryFn: () => request(Sections, 'GET', '/sections'),
});

/** The lists that forms offer to choose from. Every signed-in user may read them. */
export const listsQuery = queryOptions({
  queryKey: [...settingsKey, 'lists'],
  queryFn: () => request(Lists, 'GET', '/lists'),
});

type Named = Parameters<typeof nameOf>[2];

/**
 * Shows names from the settings in the user's language: `name('sections', section)`,
 * `name('units', unit)` or `name('items.occupations', item)`.
 */
export function useSettingNames(): (texts: string, named: Named) => string {
  const { t } = useTranslation();
  return (texts, named) => nameOf(t, texts, named);
}
