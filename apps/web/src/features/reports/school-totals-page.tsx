import { useQuery } from '@tanstack/react-query';
import { SummaryFormat } from '@wbssms/shared/reports';
import { useTranslation } from 'react-i18next';
import { Failure } from '../../ui/failure.tsx';
import { Page } from '../../ui/page.tsx';
import { DayForm } from './day-form.tsx';
import { schoolTotalsQuery, useDayInAddress } from './reports.ts';
import { SaveFiles } from './save-files.tsx';
import { SummaryTables } from './summary-tables.tsx';

/** The totals of the whole school, for those who may not see names, such as an Auditor. */
export function SchoolTotalsPage() {
  const { t } = useTranslation();
  const day = useDayInAddress();
  const { data, error, refetch, isPlaceholderData } = useQuery(schoolTotalsQuery(day));

  return (
    <Page title={t('reports:school.title')}>
      <p>{t('reports:school.about')}</p>
      <DayForm
        key={day}
        day={day}
        addressOf={(other) => ({
          pathname: '/reports/school',
          search: other ? `day=${other}` : '',
        })}
      />
      {error && <Failure error={error} onRetry={() => void refetch()} />}
      {(!data || isPlaceholderData) && !error && <p role="status">{t('app:loading')}</p>}
      {data && !isPlaceholderData && (
        <>
          {Object.values(data.total).every((count) => count === 0) && (
            <p>{t('reports:day.empty')}</p>
          )}
          <SummaryTables summary={data} />
          <SaveFiles
            reports={[
              {
                name: t('reports:save.summary'),
                formats: SummaryFormat.options,
                path: '/reports/school/totals/file',
                asked: { day },
              },
            ]}
          />
        </>
      )}
    </Page>
  );
}
