import { queryOptions, useQuery } from '@tanstack/react-query';
import { DetailsHistory, type PastValue } from '@wbssms/shared/editing';
import type { PersonProfile } from '@wbssms/shared/people';
import { useTranslation } from 'react-i18next';
import { request } from '../../api.ts';
import { useDates } from '../../dates.ts';
import { Failure } from '../../ui/failure.tsx';
import { Table } from '../../ui/table.tsx';
import { useAccess } from '../identity/session.ts';
import { peopleKey } from '../people/people.ts';
import { Recorded } from '../people/profile/recorded.tsx';
import { type Field, useShownDetails } from './shown-details.ts';

const historyQuery = (personId: string) =>
  queryOptions({
    queryKey: [...peopleKey, 'history', personId],
    queryFn: () => request(DetailsHistory, 'GET', `/people/${personId}/history`),
    // Each request for a child is logged as a view, which coming back to the window is not.
    refetchOnWindowFocus: false,
  });

/** What was changed about someone, as far as the user may see it. */
export function HistoryTab({ person }: { person: PersonProfile }) {
  const { t } = useTranslation();
  const access = useAccess();
  const { data, error, refetch } = useQuery(historyQuery(person.id));
  if (error) return <Failure error={error} onRetry={() => void refetch()} />;
  if (!data) return <p>{t('app:loading')}</p>;

  const entries = data.items.map(({ names, personal = [], ...entry }) => ({
    ...entry,
    changes: [...names, ...personal],
  }));
  return (
    <>
      {entries.length === 0 ? (
        <p>{t('editing:history.none')}</p>
      ) : (
        <HistoryTable entries={entries} />
      )}
      {access.may('spiritual_details.view', person) && (
        <p>{t('editing:history.spiritualElsewhere')}</p>
      )}
    </>
  );
}

interface Entry {
  id: string;
  changedAt: string;
  username: string;
  /** It was made to a record that was joined with this one. */
  isOfOther: boolean;
  /** Null if none was needed, and undefined if the user may not see it. */
  reason?: string | null | undefined;
  changes: { field: Field; old: PastValue; new: PastValue }[];
}

/** One row for each detail that was changed, the latest first. */
export function HistoryTable({ entries }: { entries: Entry[] }) {
  const { t } = useTranslation();
  const { showMoment } = useDates();
  const { label, show } = useShownDetails();
  const rows = entries.flatMap(({ changes, ...entry }) =>
    changes.map((change) => ({ ...entry, change })),
  );
  return (
    <Table
      name={t('editing:history.title')}
      stacked
      rows={rows}
      rowKey={({ id, change }) => `${id} ${change.field}`}
      columns={[
        { label: t('editing:history.when'), cell: ({ changedAt }) => showMoment(changedAt) },
        { label: t('editing:history.user'), cell: ({ username }) => username },
        {
          label: t('editing:history.detail'),
          cell: ({ change, isOfOther }) => (
            <>
              {label(change.field)}
              {isOfOther && <small>{t('editing:history.ofOther')}</small>}
            </>
          ),
        },
        {
          label: t('editing:history.old'),
          cell: ({ change }) => <Recorded>{show(change.field, change.old)}</Recorded>,
        },
        {
          label: t('editing:history.new'),
          cell: ({ change }) => <Recorded>{show(change.field, change.new)}</Recorded>,
        },
        ...(rows.some(({ reason }) => reason !== undefined)
          ? [
              {
                label: t('editing:history.reason'),
                cell: ({ reason }: { reason?: string | null | undefined }) =>
                  reason ?? t('editing:history.noReason'),
              },
            ]
          : []),
      ]}
    />
  );
}
