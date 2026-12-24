import { type Attendance, attendanceRate } from '@wbssms/shared/attendance-reports';
import { useTranslation } from 'react-i18next';
import styles from './reports.module.css';

/** Shows a rate, or that there is none, which is not the same as 0%. */
export function useShownRate() {
  const { t } = useTranslation();
  return (one: Attendance) => {
    const rate = attendanceRate(one);
    return rate === null
      ? t('attendanceReports:numbers.noRate')
      : t('attendanceReports:numbers.percent', { rate });
  };
}

/** The columns with numbers that every table on attendance has. */
export function useNumberColumns() {
  const { t } = useTranslation();
  const shownRate = useShownRate();
  return [
    ...(['present', 'late', 'excused', 'absent'] as const).map((name) => ({
      label: t(`attendanceReports:numbers.${name}`),
      cell: (one: Attendance) => one[name],
    })),
    { label: t('attendanceReports:summary.rate'), cell: shownRate },
    { label: t('attendanceReports:numbers.visits'), cell: ({ visits }: Attendance) => visits },
  ];
}

/** Tells how the rate comes about, and what counts. */
export function RateExplained() {
  const { t } = useTranslation();
  const cases = ['late', 'excused', 'expected', 'guest', 'closed', 'noData', 'missed'] as const;
  return (
    <section className={styles.part}>
      <h2>{t('attendanceReports:rate.title')}</h2>
      <p>{t('attendanceReports:rate.explanation')}</p>
      <ul className={styles.cases}>
        {cases.map((name) => (
          <li key={name}>{t(`attendanceReports:rate.${name}`)}</li>
        ))}
      </ul>
    </section>
  );
}
