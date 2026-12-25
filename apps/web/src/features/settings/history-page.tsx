import { useInfiniteQuery } from '@tanstack/react-query';
import type { SettingChange } from '@wbssms/shared/settings';
import { useTranslation } from 'react-i18next';
import { useDates } from '../../dates.ts';
import { useSettingNames } from '../../school.ts';
import { Button } from '../../ui/button.tsx';
import { Failure } from '../../ui/failure.tsx';
import { Page } from '../../ui/page.tsx';
import { Table } from '../../ui/table.tsx';
import { useAuditTexts } from '../audit/audit-log.ts';
import { historyQuery } from './settings.ts';
import styles from './settings.module.css';

export function HistoryPage() {
  const { t } = useTranslation();
  const { showDate, showMoment } = useDates();
  const { data, error, refetch, hasNextPage, fetchNextPage, isFetchingNextPage } =
    useInfiniteQuery(historyQuery);
  const texts = useAuditTexts();
  const nameOf = useSettingNames();

  const items = data?.pages.flatMap((page) => page.items) ?? [];
  const names = Object.fromEntries(
    (data?.pages ?? []).flatMap((page) =>
      Object.entries(page.names).map(([id, named]) => [id, nameOf(named.texts, named)]),
    ),
  );

  const describe = ({ id, changes, startsOn }: SettingChange) => (
    <ul className={styles.changes}>
      {Object.entries(changes).map(([field, change]) => {
        const values = {
          field: texts.field('settings', field),
          old: texts.value('settings', field, change.old, names),
          new: texts.value('settings', field, change.new, names),
        };
        return (
          <li key={`${id}-${field}`}>
            {change.old === null
              ? t('settings:history.set', values)
              : t('settings:history.changed', values)}
          </li>
        );
      })}
      {startsOn && <li>{t('settings:history.appliesFrom', { date: showDate(startsOn) })}</li>}
    </ul>
  );

  return (
    <Page title={t('settings:history.title')}>
      <p>{t('settings:history.explanation')}</p>
      {error && <Failure error={error} onRetry={() => void refetch()} />}
      {!data && !error && <p>{t('app:loading')}</p>}
      {data && items.length === 0 && <p>{t('settings:history.none')}</p>}
      {items.length > 0 && (
        <Table
          name={t('settings:history.title')}
          stacked
          rows={items}
          rowKey={({ id }) => id}
          columns={[
            { label: t('audit:list.when'), cell: ({ recordedAt }) => showMoment(recordedAt) },
            {
              label: t('audit:list.user'),
              cell: ({ username }) => username ?? t('audit:list.noUser'),
            },
            {
              label: t('settings:history.what'),
              cell: ({ action, recordId }) => (
                <>
                  {texts.action(action)}
                  {names[recordId] && <div className={styles.soft}>{names[recordId]}</div>}
                </>
              ),
            },
            { label: t('settings:history.change'), cell: describe },
          ]}
        />
      )}
      {hasNextPage && (
        <div>
          <Button busy={isFetchingNextPage} onClick={() => void fetchNextPage()}>
            {t('settings:history.earlier')}
          </Button>
        </div>
      )}
    </Page>
  );
}
