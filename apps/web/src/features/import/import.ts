import { queryOptions, useMutation, useQueryClient } from '@tanstack/react-query';
import {
  ImportBatch,
  ImportBatches,
  type ImportColumn,
  ImportRows,
  type ImportRowsQuery,
} from '@wbssms/shared/import';
import { useTranslation } from 'react-i18next';
import { request } from '../../api.ts';

const importKey = ['import'];

export const batchesQuery = queryOptions({
  queryKey: [...importKey, 'batches'],
  queryFn: () => request(ImportBatches, 'GET', '/import/batches'),
});

export const batchQuery = (id: string) =>
  queryOptions({
    queryKey: [...importKey, 'batch', id],
    queryFn: () => request(ImportBatch, 'GET', `/import/batches/${encodeURIComponent(id)}`),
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

/** Sends a filled-in template to be checked. */
export function useFileCheck() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (file: File) => {
      const form = new FormData();
      form.append('file', file);
      return request(ImportBatch, 'POST', '/import/batches', form);
    },
    onSuccess: () => queryClient.invalidateQueries({ queryKey: batchesQuery.queryKey }),
  });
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
