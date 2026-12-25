import { useQuery } from '@tanstack/react-query';
import type { CalledOff, DecisionDetails, TimelineItem } from '@wbssms/shared/decisions';
import { daysAfter } from '@wbssms/shared/calendar';
import type { Departure } from '@wbssms/shared/departures';
import type { CorrectedFact, RecordedCorrection } from '@wbssms/shared/membership-corrections';
import { FormType } from '@wbssms/shared/membership';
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
    <>
      <section className={styles.part}>
        <h2>{t('membership:timeline.title')}</h2>
        {error && <Failure error={error} onRetry={() => void refetch()} />}
        {!data && !error && <p>{t('app:loading')}</p>}
        {data?.items.length === 0 && <p>{t('membership:timeline.empty')}</p>}
        {data && data.items.length > 0 && (
          <Table
            name={t('membership:timeline.title')}
            stacked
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
      {data?.corrections && data.corrections.length > 0 && <Corrected items={data.corrections} />}
      {data?.departures && data.departures.length > 0 && <Departed items={data.departures} />}
    </>
  );
}

/** When they left as a Learner, died or came back. */
function Departed({ items }: { items: Departure[] }) {
  const { t } = useTranslation();
  const { showDate } = useDates();
  return (
    <section className={styles.part}>
      <h2>{t('membership:departures.history')}</h2>
      <Table
        name={t('membership:departures.history')}
        stacked
        rows={items}
        rowKey={({ id }) => id}
        columns={[
          {
            label: t('membership:timeline.what'),
            cell: ({ kind }) => t(`membership:departures.kinds.${kind}`),
          },
          { label: t('membership:fields.startsOn'), cell: ({ startsOn }) => showDate(startsOn) },
          {
            label: t('membership:departures.until'),
            cell: ({ kind, mistake, ...one }) => {
              if (mistake) return t('membership:departures.wasMistake');
              if (one.return) return showDate(daysAfter(one.return.startsOn, -1));
              return kind === 'left' && t('membership:timeline.open');
            },
          },
          {
            label: t('membership:timeline.why'),
            cell: ({ reason, mistake, ...one }) => (
              <>
                <div>{t('membership:departures.said', { reason })}</div>
                {one.return && <div>{t('membership:departures.saidBack', one.return)}</div>}
                {mistake && <div>{t('membership:departures.saidMistake', mistake)}</div>}
              </>
            ),
          },
        ]}
      />
    </section>
  );
}

/** What was put right, with what stood there before. */
function Corrected({ items }: { items: RecordedCorrection[] }) {
  const { t } = useTranslation();
  const { showDate, showMoment } = useDates();
  const valueName = useValueNames();
  const show = (field: CorrectedFact['field'], value: CorrectedFact['old']): string => {
    if (value === null) return t('membership:corrections.none');
    if (typeof value === 'boolean') {
      return t(value ? 'membership:verified' : 'membership:notVerified');
    }
    if (field === 'category' || field === 'status') return valueName(field, value);
    if (field === 'type') return t(`membership:forms.${FormType.parse(value)}`);
    const isDay = ['joinedOn', 'regularSince', 'probationEndsOn'].includes(field);
    return isDay ? showDate(value) : value;
  };
  return (
    <section className={styles.part}>
      <h2>{t('membership:corrections.recorded')}</h2>
      <Table
        name={t('membership:corrections.recorded')}
        stacked
        rows={items}
        rowKey={({ id }) => id}
        columns={[
          {
            label: t('membership:corrections.when'),
            cell: ({ recordedAt }) => showMoment(recordedAt),
          },
          {
            label: t('membership:corrections.what'),
            cell: ({ changes }) =>
              changes.map(({ field, old, new: now }) => (
                <div key={field}>
                  {t('membership:corrections.changed', {
                    field: t(`membership:fields.${field}`),
                    old: show(field, old),
                    new: show(field, now),
                  })}
                </div>
              )),
          },
          { label: t('membership:fields.reason'), cell: ({ reason }) => reason },
        ]}
      />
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
