import { queryOptions } from '@tanstack/react-query';
import { AuditEntries, AuditEntry, AuditFilters, AuditSearch } from '@wbssms/shared/audit';
import { IsoDate, RecordedDate } from '@wbssms/shared/calendar';
import { useTranslation } from 'react-i18next';
import { useSearchParams } from 'react-router';
import { z } from 'zod';
import { request } from '../../api.ts';
import { useDates } from '../../dates.ts';

const IsoDateTime = z.iso.datetime();

export const auditLogKey = ['audit-log'];

export const filtersQuery = queryOptions({
  queryKey: [...auditLogKey, 'filters'],
  queryFn: () => request(AuditFilters, 'GET', '/audit-log/filters'),
});

export const entriesQuery = (search: AuditSearch) =>
  queryOptions({
    queryKey: [...auditLogKey, 'entries', search],
    queryFn: () =>
      request(AuditEntries, 'GET', `/audit-log/entries?${new URLSearchParams(search)}`),
  });

export const entryQuery = (id: string) =>
  queryOptions({
    queryKey: [...auditLogKey, 'entry', id],
    queryFn: () => request(AuditEntry, 'GET', `/audit-log/entries/${encodeURIComponent(id)}`),
  });

/**
 * The address of the page holds the search and the open entry, so that going back and sending
 * someone a link both work.
 */
export function useAuditLogAddress() {
  const [parameters] = useSearchParams();
  const known = Object.keys(AuditSearch.shape);
  const search: AuditSearch = Object.fromEntries(
    [...parameters].filter(([name, value]) => known.includes(name) && value),
  );
  const { before, ...filters } = search;
  return {
    search,
    /** The search without the page it is at. */
    filters,
    isFirstPage: !before,
    openEntry: parameters.get('entry'),
    /** The address of this search with an entry open, or without one. */
    withEntry: (id?: string) => addressOf(search, id),
  };
}

export function addressOf(search: AuditSearch, entry?: string): string {
  const parameters = new URLSearchParams({ ...search, ...(entry && { entry }) });
  return parameters.size > 0 ? `/audit?${parameters}` : '/audit';
}

/** Puts what the log holds into words. Every module has the texts of its own actions and records. */
export function useAuditTexts() {
  const { t, i18n } = useTranslation();
  const { showDate, showMoment } = useDates();
  const text = (group: string) => (name: string) => {
    const [area, key] = name.split('.');
    return t(`${area}:${group}.${key}`, { defaultValue: name });
  };

  /** A stored value, by the area of its action and the name of its field. `names` are by id. */
  const value = (
    area: string,
    field: string,
    stored: unknown,
    names: Record<string, string> = {},
  ): string => {
    if (stored === null || stored === undefined || stored === '') return t('audit:entry.nothing');
    if (typeof stored === 'boolean') return t(stored ? 'audit:entry.yes' : 'audit:entry.no');
    if (Array.isArray(stored)) {
      if (stored.length === 0) return t('audit:entry.nothing');
      return stored.map((item) => value(area, field, item, names)).join(', ');
    }
    if (typeof stored === 'object') {
      if ('sensitive' in stored) return t('audit:entry.notKept');
      const approximate = RecordedDate.safeParse(stored);
      return approximate.success ? showDate(approximate.data) : JSON.stringify(stored);
    }
    const written = String(stored);
    if (i18n.exists(`${area}:values.${field}`)) {
      return t(`${area}:values.${field}`, { value: written });
    }
    if (Object.hasOwn(names, written)) return names[written]!;
    if (IsoDate.safeParse(written).success) return showDate(written);
    if (IsoDateTime.safeParse(written).success) return showMoment(written);
    return written;
  };

  return {
    action: text('audit'),
    recordType: text('records'),
    field: (area: string, name: string) => t(`${area}:fields.${name}`, { defaultValue: name }),
    value,
  };
}
