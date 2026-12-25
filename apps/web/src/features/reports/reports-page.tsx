import { useTranslation } from 'react-i18next';
import { CardLinks } from '../../ui/card-links.tsx';
import { Page } from '../../ui/page.tsx';
import { useAccess } from '../identity/session.ts';

/** The reports that the user may open. */
export function ReportsPage() {
  const { t } = useTranslation();
  const access = useAccess();
  const reports = [
    access.mayAnywhere('reports.view') && {
      to: '/reports/members',
      icon: 'people' as const,
      title: t('reports:members.title'),
      about: t('reports:members.about'),
    },
    access.mayAnywhere('reports.view') && {
      to: '/reports/attendance',
      icon: 'calendar' as const,
      title: t('attendanceReports:title'),
      about: t('attendanceReports:about'),
    },
    // Whoever may see everyone finds the same totals in the summary of the first report.
    access.may('reports.view_totals') &&
      !access.may('reports.view') && {
        to: '/reports/school',
        icon: 'chart' as const,
        title: t('reports:school.title'),
        about: t('reports:school.about'),
      },
    access.may('reports.view_totals') &&
      !access.may('reports.view') && {
        to: '/reports/school-attendance',
        icon: 'calendar' as const,
        title: t('attendanceReports:school.title'),
        about: t('attendanceReports:school.about'),
      },
  ].filter((report) => !!report);

  return (
    <Page title={t('reports:title')}>
      <p>{t('reports:explanation')}</p>
      <CardLinks heading="h2" links={reports} />
    </Page>
  );
}
