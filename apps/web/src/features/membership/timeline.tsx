import { useQuery } from '@tanstack/react-query';
import type { CalledOff, DecisionDetails, TimelineItem } from '@wbssms/shared/decisions';
import { useTranslation } from 'react-i18next';
import { useDates } from '../../dates.ts';
import { listsQuery, useSettingNames } from '../../school.ts';
import { Failure } from '../../ui/failure.tsx';
import { Table } from '../../ui/table.tsx';
import { timelineQuery, useValueNames } from './membership.ts';
import styles from './membership.module.css';

/** Every Status, Category and Section of a person with its days, and what led to it. */
export function TimelineTable({ personId }: { personId: string }) {
  const { t } = useTranslation();
  const { showDate } = useDates();
  const valueName = useValueNames();
  const { data, error, refetch } = useQuery(timelineQuery(personId));

  return (
    <section className={styles.part}>
      <h2>{t('membership:timeline.title')}</h2>
      {error && <Failure error={error} onRetry={() => void refetch()} />}
      {!data && !error && <p>{t('app:loading')}</p>}
      {data?.items.length === 0 && <p>{t('membership:timeline.empty')}</p>}
      {data && data.items.length > 0 && (
        <Table
          name={t('membership:timeline.title')}
          rows={data.items}
          rowKey={({ id }) => id}
          columns={[
            {
              label: t('membership:timeline.what'),
              cell: (item) =>
                t('membership:said', {
                  field: t(`membership:timeline.kinds.${item.kind}`),
                  value: valueName(item.kind, item.value),
                }),
            },
            {
              label: t('membership:fields.startsOn'),
              cell: ({ startsOn }) => showDate(startsOn),
            },
            {
              label: t('membership:fields.endsOn'),
              cell: ({ endsOn, isReplaced, isAutomatic, calledOff }) => {
                if (calledOff) return t('membership:timeline.calledOff');
                // What happened by itself was in force until a correction or a decision showed otherwise.
                if (isReplaced && isAutomatic) return t('membership:timeline.takenBack');
                if (isReplaced) return t('membership:timeline.replaced');
                return endsOn ? showDate(endsOn) : t('membership:timeline.open');
              },
            },
            { label: t('membership:timeline.why'), cell: (item) => <Why item={item} /> },
          ]}
        />
      )}
    </section>
  );
}

function Why({ item }: { item: TimelineItem }) {
  const { t } = useTranslation();
  const { kind, form, isAutomatic, decision, calledOff } = item;
  if (form) return t(`membership:forms.${form}`);
  if (isAutomatic) {
    return t(`membership:timeline.${kind === 'category' ? 'turned18' : 'automatic'}`);
  }
  if (decision) {
    return (
      <>
        <Details {...decision} />
        {calledOff && <CalledOffFor {...calledOff} />}
      </>
    );
  }
  // Whoever may not see the details is not told whether a Section was chosen by a decision.
  if (kind === 'section') return decision === null ? t('membership:timeline.registration') : null;
  return t('membership:timeline.decision');
}

function CalledOffFor({ reason, decisionReference }: CalledOff) {
  const { t } = useTranslation();
  if (!reason) return <div>{t('membership:timeline.calledOffBecause')}</div>;
  return (
    <>
      <div>{t('membership:callingOff.kind')}</div>
      <div>{t('membership:said', { field: t('membership:fields.reason'), value: reason })}</div>
      {decisionReference && (
        <div>
          {t('membership:said', {
            field: t('membership:fields.decisionReference'),
            value: decisionReference,
          })}
        </div>
      )}
    </>
  );
}

function Details({ terminationReasonId, ...details }: DecisionDetails) {
  const { t } = useTranslation();
  const settingName = useSettingNames();
  const { data } = useQuery(listsQuery);
  const why = data?.lists.termination_reasons.find(({ id }) => id === terminationReasonId);
  return (
    <>
      <div>{t('membership:timeline.decision')}</div>
      {why && <div>{settingName('items.termination_reasons', why)}</div>}
      {(['reason', 'decisionReference', 'letterReference'] as const).map(
        (field) =>
          details[field] && (
            <div key={field}>
              {t('membership:said', {
                field: t(`membership:fields.${field}`),
                value: details[field],
              })}
            </div>
          ),
      )}
    </>
  );
}
