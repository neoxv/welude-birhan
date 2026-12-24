import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';
import { Page } from '../../ui/page.tsx';
import { useAccess } from '../identity/session.ts';
import styles from './reports.module.css';

/** The reports that the user may open. */
export function ReportsPage() {
  const { t } = useTranslation();
  const access = useAccess();
  const reports = [
    access.mayAnywhere('reports.view') && {
      to: '/reports/members',
      title: t('reports:members.title'),
      about: t('reports:members.about'),
    },
    access.mayAnywhere('reports.view') && {
      to: '/reports/attendance',
      title: t('attendanceReports:title'),
      about: t('attendanceReports:about'),
    },
    // Whoever may see everyone finds the same totals in the summary of the first report.
    access.may('reports.view_totals') &&
      !access.may('reports.view') && {
        to: '/reports/school',
        title: t('reports:school.title'),
        about: t('reports:school.about'),
      },
    access.may('reports.view_totals') &&
      !access.may('reports.view') && {
        to: '/reports/school-attendance',
        title: t('attendanceReports:school.title'),
        about: t('attendanceReports:school.about'),
      },
  ].filter((report) => !!report);

  return (
    <Page title={t('reports:title')}>
      <p>{t('reports:explanation')}</p>
      <ul className={styles.reports}>
        {reports.map(({ to, title, about }) => (
          <li key={to}>
            <h2>
              <Link to={to}>{title}</Link>
            </h2>
            <p>{about}</p>
          </li>
        ))}
      </ul>
    </Page>
  );
}
