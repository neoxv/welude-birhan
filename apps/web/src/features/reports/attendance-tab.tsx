import { useQuery } from '@tanstack/react-query';
import type { PersonProfile } from '@wbssms/shared/people';
import { useTranslation } from 'react-i18next';
import { useDates } from '../../dates.ts';
import { type Fact, Facts } from '../../ui/facts.tsx';
import { Failure } from '../../ui/failure.tsx';
import { Pages } from '../../ui/pages.tsx';
import { Table } from '../../ui/table.tsx';
import { AttendanceMark } from '../attendance/marks.tsx';
import { useAccess } from '../identity/session.ts';
import { historyQuery, useAttendanceAddress } from './attendance.ts';
import { RateExplained, useNumberColumns, useShownRate } from './attendance-numbers.tsx';
import { PeriodForm } from './period-form.tsx';
import styles from './reports.module.css';

/** What is recorded about one person at closed Sessions, with their rate. */
export function AttendanceTab({ person }: { person: PersonProfile }) {
  const { t } = useTranslation();
  const access = useAccess();
  const { calendar, showDate, showMoment } = useDates();
  const { period, page, changed } = useAttendanceAddress('year');
  const { data, error, refetch, isPlaceholderData } = useQuery(
    historyQuery(person.id, period, page),
  );
  const rateLabel = t('attendanceReports:summary.rate');
  const shownRate = useShownRate();
  const counts = useNumberColumns().filter(({ label }) => label !== rateLabel);
  const shown = isPlaceholderData ? undefined : data;

  return (
    <>
      <PeriodForm
        key={`${calendar} ${period.from} ${period.to}`}
        period={period}
        addressOf={({ from, to }) => changed({ from, to })}
      />
      {/* The same whether something is left out or not: a difference would tell of another Section. */}
      {access.sections('reports.view') !== 'all' && <p>{t('attendanceReports:history.limited')}</p>}
      {error && <Failure error={error} onRetry={() => void refetch()} />}
      {!shown && !error && <p role="status">{t('app:loading')}</p>}
      {shown && (
        <section className={styles.part}>
          <h2>
            {t('attendanceReports:period.days', {
              from: showDate(period.from),
              to: showDate(period.to),
            })}
          </h2>
          <Facts
            framed
            facts={[
              [rateLabel, shownRate(shown)],
              ...counts.map(({ label, cell }): Fact => [label, cell(shown)]),
              [t('attendanceReports:people.missedInARow'), shown.missedInARow],
              [
                t('attendanceReports:people.lastCameOn'),
                shown.lastCameOn
                  ? showDate(shown.lastCameOn)
                  : t('attendanceReports:history.never'),
              ],
            ]}
          />
          {shown.total === 0 ? (
            <p>{t('attendanceReports:history.none')}</p>
          ) : (
            <Table
              name={t('attendanceReports:sessions.title')}
              stacked
              rows={shown.items}
              rowKey={({ sessionId }) => sessionId}
              columns={[
                {
                  label: t('attendance:fields.startsAt'),
                  cell: ({ startsAt }) => showMoment(startsAt),
                },
                { label: t('attendance:fields.programId'), cell: ({ program }) => program.name },
                {
                  label: t('attendanceReports:history.title'),
                  cell: ({ status, isExpected }) => (
                    <AttendanceMark status={status}>
                      {isExpected
                        ? t(`attendance:statuses.${status}`)
                        : t('attendanceReports:history.asGuest', {
                            status: t(`attendance:statuses.${status}`),
                          })}
                    </AttendanceMark>
                  ),
                },
              ]}
            />
          )}
          <Pages
            page={page}
            pages={Math.max(1, Math.ceil(shown.total / shown.pageSize))}
            addressOf={(other) => changed({ page: other })}
          />
        </section>
      )}
      <RateExplained />
    </>
  );
}
