import { useQuery } from '@tanstack/react-query';
import type { AuditEntry } from '@wbssms/shared/audit';
import { type ReactNode, useEffect, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';
import { useDates } from '../../dates.ts';
import { Failure } from '../../ui/failure.tsx';
import { Table } from '../../ui/table.tsx';
import { addressOf, entryQuery, useAuditLogAddress, useAuditTexts } from './audit-log.ts';
import styles from './audit-log.module.css';

/** One entry beside the list, or above it where there is no room. */
export function EntryDetails({ id }: { id: string }) {
  const { t } = useTranslation();
  const { withEntry } = useAuditLogAddress();
  const { data: entry, error, refetch } = useQuery(entryQuery(id));

  return (
    <aside className={styles.entry} aria-label={t('audit:entry.title')}>
      {error && <Failure error={error} onRetry={() => void refetch()} />}
      {!entry && !error && <p>{t('app:loading')}</p>}
      {entry && <Entry entry={entry} />}
      <Link to={withEntry()}>{t('audit:entry.close')}</Link>
    </aside>
  );
}

function Entry({ entry }: { entry: AuditEntry }) {
  const { t } = useTranslation();
  const { showMoment } = useDates();
  const texts = useAuditTexts();
  const heading = useRef<HTMLHeadingElement>(null);
  // Takes people who cannot see the page, or whose screen shows only the list, to the entry.
  useEffect(() => heading.current?.focus(), []);

  const { user, action, record, person } = entry;
  const area = action.split('.')[0]!;
  const changes = Object.entries(entry.changes);
  const details = Object.entries(entry.details);

  return (
    <>
      <h2 ref={heading} tabIndex={-1}>
        {texts.action(action)}
      </h2>
      <Facts
        facts={[
          [t('audit:list.when'), showMoment(entry.recordedAt)],
          [t('audit:list.user'), user?.username ?? t('audit:list.noUser')],
          record && [
            t('audit:list.record'),
            record.name
              ? t('audit:list.named', {
                  type: texts.recordType(record.type),
                  name: record.name,
                })
              : texts.recordType(record.type),
          ],
          record && [t('audit:entry.recordId'), record.id],
          person?.memberNumber && [t('audit:list.person'), person.memberNumber],
          person && [t('audit:entry.personId'), person.id],
        ]}
      />
      {changes.length > 0 && (
        <section className={styles.part}>
          <h3>{t('audit:entry.changes')}</h3>
          <Table
            name={t('audit:entry.changes')}
            rows={changes}
            rowKey={([field]) => field}
            columns={[
              { label: t('audit:entry.field'), cell: ([field]) => texts.field(area, field) },
              {
                label: t('audit:entry.old'),
                cell: ([field, change]) =>
                  'sensitive' in change
                    ? t('audit:entry.sensitive')
                    : texts.value(area, field, change.old, entry.names),
              },
              {
                label: t('audit:entry.new'),
                cell: ([field, change]) =>
                  'sensitive' in change
                    ? t('audit:entry.sensitive')
                    : texts.value(area, field, change.new, entry.names),
              },
            ]}
          />
        </section>
      )}
      {details.length > 0 && (
        <section className={styles.part}>
          <h3>{t('audit:entry.details')}</h3>
          <Facts
            facts={details.map(([name, value]) => [
              texts.field(area, name),
              texts.value(area, name, value, entry.names),
            ])}
          />
        </section>
      )}
      <section className={styles.part}>
        <h3>{t('audit:entry.related')}</h3>
        <ul className={styles.related}>
          {user && (
            <li>
              <Link to={addressOf({ userId: user.id }, entry.id)}>{t('audit:entry.sameUser')}</Link>
            </li>
          )}
          {person && (
            <li>
              <Link to={addressOf({ person: person.id }, entry.id)}>
                {t('audit:entry.samePerson')}
              </Link>
            </li>
          )}
          {record && (
            <li>
              <Link to={addressOf({ recordId: record.id }, entry.id)}>
                {t('audit:entry.sameRecord')}
              </Link>
            </li>
          )}
        </ul>
      </section>
    </>
  );
}

type Fact = [name: string, value: ReactNode];

function Facts({ facts }: { facts: (Fact | null | undefined | '')[] }) {
  return (
    <dl className={styles.facts}>
      {facts.map(
        (fact) =>
          fact && (
            <div key={fact[0]}>
              <dt>{fact[0]}</dt>
              <dd>{fact[1]}</dd>
            </div>
          ),
      )}
    </dl>
  );
}
