import { useQuery } from '@tanstack/react-query';
import { SchoolAttendanceQuery, sumOfMonths } from '@wbssms/shared/attendance-reports';
import { type IsoDate, toEthiopian, yearRange } from '@wbssms/shared/calendar';
import { SummaryFormat } from '@wbssms/shared/reports';
import { type FormEvent, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate, useSearchParams } from 'react-router';
import { useDates } from '../../dates.ts';
import { Button } from '../../ui/button.tsx';
import { Failure } from '../../ui/failure.tsx';
import { Page } from '../../ui/page.tsx';
import { Table } from '../../ui/table.tsx';
import { TextField } from '../../ui/text-field.tsx';
import { schoolAttendanceQuery } from './attendance.ts';
import { SaveFiles } from './save-files.tsx';
import styles from './reports.module.css';

const yearIn = (text: unknown) => SchoolAttendanceQuery.safeParse({ year: text }).data?.year;

/** How many came in each month, for those who may not see names, such as an Auditor. */
export function SchoolAttendancePage() {
  const { t } = useTranslation();
  const { today, showDate } = useDates();
  const navigate = useNavigate();
  const [parameters] = useSearchParams();
  // The months are Ethiopian ones, whatever calendar the user prefers.
  const thisYear = toEthiopian(today).year;
  const year = Math.min(yearIn(parameters.get('year')) ?? thisYear, thisYear);
  const { data, error, refetch, isPlaceholderData } = useQuery(schoolAttendanceQuery(year));
  const [wrong, setWrong] = useState<string>();
  const field = useRef<HTMLInputElement>(null);
  const shown = isPlaceholderData ? undefined : data;

  const days = ({ from, to }: { from: IsoDate; to: IsoDate }) =>
    t('attendanceReports:period.days', { from: showDate(from), to: showDate(to) });

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const next = yearIn(new FormData(event.currentTarget).get('year'));
    if (next === undefined || next > thisYear) {
      setWrong(
        next === undefined
          ? t('attendanceReports:period.noSuchYear', yearRange)
          : t('attendanceReports:period.inFuture'),
      );
      return field.current?.focus();
    }
    setWrong(undefined);
    void navigate(`?year=${next}`);
  };

  return (
    <Page title={t('attendanceReports:school.title')}>
      <p>{t('attendanceReports:school.about')}</p>
      <form key={year} className={styles.fields} noValidate onSubmit={submit}>
        <TextField
          ref={field}
          label={t('attendanceReports:school.year')}
          name="year"
          inputMode="numeric"
          autoComplete="off"
          defaultValue={year}
          hint={t('calendar:field.typedIn.ethiopian')}
          error={wrong}
        />
        <Button type="submit">{t('attendanceReports:school.show')}</Button>
      </form>
      {error && <Failure error={error} onRetry={() => void refetch()} />}
      {!shown && !error && <p role="status">{t('app:loading')}</p>}
      {shown?.months.length === 0 && shown.waiting.length === 0 && (
        <p>{t('attendanceReports:school.none')}</p>
      )}
      {shown && shown.waiting.length > 0 && (
        <>
          <p>{t('attendanceReports:school.waitsFor')}</p>
          <ul>
            {shown.waiting.map((month) => (
              <li key={month.from}>{days(month)}</li>
            ))}
          </ul>
        </>
      )}
      {shown && shown.months.length > 0 && (
        <>
          <Table
            name={t('attendanceReports:school.title')}
            stacked
            rows={[
              ...shown.months.map((month) => ({
                ...month,
                id: month.from,
                label: days(month),
              })),
              { ...sumOfMonths(shown.months), id: 'total', label: t('reports:summary.total') },
            ]}
            rowKey={({ id }) => id}
            columns={[
              { label: t('attendanceReports:school.month'), cell: ({ label }) => label },
              { label: t('attendanceReports:sessions.title'), cell: ({ sessions }) => sessions },
              { label: t('attendanceReports:school.came'), cell: ({ came }) => came },
              {
                label: t('attendanceReports:school.didNotCome'),
                cell: ({ didNotCome }) => didNotCome ?? t('attendanceReports:school.few'),
              },
              { label: t('attendanceReports:numbers.visits'), cell: ({ visits }) => visits },
            ]}
          />
          <p>{t('attendanceReports:school.together')}</p>
          <SaveFiles
            reports={[
              {
                name: t('reports:save.summary'),
                formats: SummaryFormat.options,
                path: '/reports/school/attendance/file',
                asked: { year },
              },
            ]}
          />
        </>
      )}
    </Page>
  );
}
