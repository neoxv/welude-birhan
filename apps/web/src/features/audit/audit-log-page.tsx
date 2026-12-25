import { useQuery } from '@tanstack/react-query';
import type { AuditEntrySummary } from '@wbssms/shared/audit';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';
import { useDates } from '../../dates.ts';
import { Failure } from '../../ui/failure.tsx';
import { Page } from '../../ui/page.tsx';
import { Table } from '../../ui/table.tsx';
import {
  addressOf,
  entriesQuery,
  filtersQuery,
  useAuditLogAddress,
  useAuditTexts,
} from './audit-log.ts';
import styles from './audit-log.module.css';
import { EntryDetails } from './entry-details.tsx';
import { FilterForm } from './filter-form.tsx';

export function AuditLogPage() {
  const { t } = useTranslation();
  const { filters, openEntry } = useAuditLogAddress();
  const { data: choices, error, refetch } = useQuery(filtersQuery);

  return (
    <Page title={t('audit:title')}>
      {error && <Failure error={error} onRetry={() => void refetch()} />}
      {choices && (
        // Going back, or following a link to another search, fills the form anew.
        <FilterForm key={addressOf(filters)} filters={filters} choices={choices} />
      )}
      {!choices && !error && <p>{t('app:loading')}</p>}
      {/* Not before the form above them, which would push them away from under the pointer. */}
      {(choices ?? error) && (
        <div className={styles.results}>
          {openEntry && <EntryDetails key={openEntry} id={openEntry} />}
          <Entries />
        </div>
      )}
    </Page>
  );
}

function Entries() {
  const { t } = useTranslation();
  const { showMoment } = useDates();
  const { search, filters, isFirstPage, openEntry, withEntry } = useAuditLogAddress();
  const { data, error, refetch } = useQuery(entriesQuery(search));
  const texts = useAuditTexts();
  const count = data?.items.length ?? 0;

  return (
    <section className={styles.list}>
      {error && <Failure error={error} onRetry={() => void refetch()} />}
      <p role="status">
        {!data && !error && t('app:loading')}
        {data &&
          (count === 0
            ? t('audit:list.empty')
            : t(data.older ? 'audit:list.countAndMore' : 'audit:list.count', { count }))}
      </p>
      {data && count > 0 && (
        <Table
          name={t('audit:title')}
          stacked
          rows={data.items}
          rowKey={({ id }) => id}
          columns={[
            {
              label: t('audit:list.when'),
              cell: ({ id, recordedAt }) => (
                <Link
                  className={styles.when}
                  to={withEntry(id)}
                  aria-current={id === openEntry || undefined}
                >
                  {showMoment(recordedAt)}
                </Link>
              ),
            },
            {
              label: t('audit:list.user'),
              cell: ({ user }) => user?.username ?? t('audit:list.noUser'),
            },
            { label: t('audit:list.action'), cell: ({ action }) => texts.action(action) },
            {
              label: t('audit:list.record'),
              cell: ({ record }) =>
                record &&
                t('audit:list.named', {
                  type: texts.recordType(record.type),
                  name: record.name ?? shortened(record.id),
                }),
            },
            { label: t('audit:list.person'), cell: personName },
          ]}
        />
      )}
      <nav aria-label={t('audit:list.pages')} className={styles.pages}>
        {!isFirstPage && <Link to={addressOf(filters)}>{t('audit:list.newest')}</Link>}
        {data?.older && (
          <Link to={addressOf({ ...filters, before: data.older })}>{t('audit:list.older')}</Link>
        )}
      </nav>
    </section>
  );
}

const personName = ({ person }: AuditEntrySummary) =>
  person && (person.memberNumber ?? shortened(person.id));

/** Enough of an identifier to tell records apart in a list. The open entry shows all of it. */
const shortened = (id: string) => (id.length > 12 ? `${id.slice(0, 8)}…` : id);
