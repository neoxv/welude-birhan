import { queryOptions, useMutation, useQueryClient } from '@tanstack/react-query';
import {
  ImportBatches,
  type ImportColumn,
  ImportCommitted,
  ImportComparison,
  type ImportDuplicate,
  ImportOrigins,
  type ImportRowDecision,
  ImportRows,
  type ImportRowsQuery,
  OpenedImportBatch,
} from '@wbssms/shared/import';
import { useTranslation } from 'react-i18next';
import { command, request } from '../../api.ts';
import { peopleKey } from '../people/people.ts';

const importKey = ['import'];

export const batchesQuery = queryOptions({
  queryKey: [...importKey, 'batches'],
  queryFn: () => request(ImportBatches, 'GET', '/import/batches'),
});

export const batchQuery = (id: string) =>
  queryOptions({
    queryKey: [...importKey, 'batch', id],
    queryFn: () => request(OpenedImportBatch, 'GET', `/import/batches/${encodeURIComponent(id)}`),
  });

export const rowsQuery = (id: string, { state, page }: ImportRowsQuery) =>
  queryOptions({
    queryKey: [...importKey, 'rows', id, state, page],
    queryFn: () => {
      const search = new URLSearchParams({ page: String(page), ...(state && { state }) });
      return request(ImportRows, 'GET', `/import/batches/${encodeURIComponent(id)}/rows?${search}`);
    },
    // Each view is in the audit log, so only a user's own action makes one.
    refetchOnWindowFocus: false,
  });

/** A row beside those whom it resembles. */
export const comparisonQuery = (id: string, number: number) =>
  queryOptions({
    queryKey: [...importKey, 'comparison', id, number],
    queryFn: () =>
      request(
        ImportComparison,
        'GET',
        `/import/batches/${encodeURIComponent(id)}/rows/${number}/comparison`,
      ),
    refetchOnWindowFocus: false,
  });

/** From which files and rows a person came. */
export const originsQuery = (personId: string) =>
  queryOptions({
    queryKey: [...importKey, 'origins', personId],
    queryFn: () => request(ImportOrigins, 'GET', `/import/origins/${encodeURIComponent(personId)}`),
  });

/** Decides who is whom in a row, or leaves it out. */
export function useRowDecision(id: string, number: number) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (decision: ImportRowDecision) =>
      command('PUT', `/import/batches/${encodeURIComponent(id)}/rows/${number}/decision`, decision),
    // Also after a refusal, which means that something is different by now.
    onSettled: () => queryClient.invalidateQueries({ queryKey: importKey }),
  });
}

/** Lets rows enter the register. It can be tried again: who is there already is not added twice. */
export function useCommit(id: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (rows: number[]) =>
      request(ImportCommitted, 'POST', `/import/batches/${encodeURIComponent(id)}/commits`, {
        rows,
      }),
    onSettled: () =>
      Promise.all([
        queryClient.invalidateQueries({ queryKey: importKey }),
        queryClient.invalidateQueries({ queryKey: peopleKey }),
      ]),
  });
}

/** Sends a filled-in template to be checked. */
export function useFileCheck() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (file: File) => {
      const form = new FormData();
      form.append('file', file);
      return request(OpenedImportBatch, 'POST', '/import/batches', form);
    },
    onSuccess: () => queryClient.invalidateQueries({ queryKey: batchesQuery.queryKey }),
  });
}

/** Why two people may be the same, in words. */
export function useReasons(): (duplicate: ImportDuplicate) => string {
  const { t } = useTranslation();
  return ({ reasons }) =>
    reasons.map((each) => t([`import:reasons.${each}`, `duplicates:reasons.${each}`])).join('; ');
}

/**
 * Names a column as the user's language has it. The headings of a file are always in English, so
 * others see them as well.
 */
export function useColumnNames(): (column: ImportColumn) => string {
  const { t, i18n } = useTranslation();
  return (column) => {
    const heading = t(`import:columns.${column}.name`, { lng: 'en' });
    if (i18n.language === 'en') return heading;
    return `${t(`import:columns.${column}.name`)} (${heading})`;
  };
}
