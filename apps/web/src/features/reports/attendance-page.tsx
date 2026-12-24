import { useQuery } from '@tanstack/react-query';
import type { AttendanceReport, AttendanceSummary } from '@wbssms/shared/attendance-reports';
import { ReportFormat, SummaryFormat } from '@wbssms/shared/reports';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router';
import { useDates } from '../../dates.ts';
import { sectionsQuery } from '../../school.ts';
import { Facts } from '../../ui/facts.tsx';
import { Failure } from '../../ui/failure.tsx';
import { Page } from '../../ui/page.tsx';
import { SelectField } from '../../ui/select-field.tsx';
import { Table } from '../../ui/table.tsx';
import { Tabs } from '../../ui/tabs.tsx';
import { useAccess } from '../identity/session.ts';
import { useSectionNames } from '../people/people.ts';
import {
  attendanceSummaryQuery,
  reportedProgramsQuery,
  useAttendanceAddress,
} from './attendance.ts';
import { AttendedSessions, AttendingPeople } from './attendance-lists.tsx';
import { RateExplained, useNumberColumns, useShownRate } from './attendance-numbers.tsx';
import { PeriodForm } from './period-form.tsx';
import { SaveFiles } from './save-files.tsx';
import styles from './reports.module.css';

/** Who came to the Sessions of a period. The address holds the period and the filters. */
export function AttendancePage() {
  const { t, i18n } = useTranslation();
  const access = useAccess();
  const { calendar, showDate } = useDates();
  const sectionName = useSectionNames();
  const navigate = useNavigate();
  const address = useAttendanceAddress('month');
  const { period, filters, missedInARow, order, changed } = address;
  const asked: AttendanceReport = { ...period, ...filters };
  const summary = useQuery(attendanceSummaryQuery(asked));
  const programs = useQuery(reportedProgramsQuery);
  const sectionList = useQuery(sectionsQuery);
  const sections = access.sections('reports.view');
  const shown = summary.isPlaceholderData ? undefined : summary.data;
  const failed = [summary, programs, sectionList].filter(({ isError }) => isError);

  return (
    <Page title={t('attendanceReports:title')}>
      {sections !== 'all' && (
        <p>
          {t('attendanceReports:sections', {
            sections: new Intl.ListFormat(i18n.language).format(sections.map(sectionName)),
          })}
        </p>
      )}
      <PeriodForm
        key={`${calendar} ${period.from} ${period.to}`}
        period={period}
        addressOf={({ from, to }) => changed({ from, to })}
      />
      <div className={styles.fields}>
        <SelectField
          label={t('attendance:fields.programId')}
          name="programId"
          value={filters.programId ?? ''}
          emptyOption={t('attendanceReports:filters.allPrograms')}
          options={(programs.data?.items ?? []).map(({ id, name }) => ({ value: id, label: name }))}
          onChange={(event) => void navigate(changed({ programId: event.target.value }))}
        />
        {(sections === 'all' || sections.length > 1) && (
          <SelectField
            label={t('people:fields.sectionId')}
            name="sectionId"
            value={filters.sectionId ?? ''}
            emptyOption={t('attendanceReports:filters.allSections')}
            options={(sectionList.data?.items ?? [])
              .filter(({ id }) => sections === 'all' || sections.includes(id))
              .map(({ id }) => ({ value: id, label: sectionName(id) }))}
            hint={t('attendanceReports:filters.sectionHint')}
            onChange={(event) => void navigate(changed({ sectionId: event.target.value }))}
          />
        )}
      </div>
      <h2>
        {t('attendanceReports:period.days', {
          from: showDate(period.from),
          to: showDate(period.to),
        })}
      </h2>
      {failed[0] && (
        <Failure
          error={failed[0].error}
          onRetry={() => void Promise.all(failed.map((query) => query.refetch()))}
        />
      )}
      <p role="status">
        {!shown && !summary.error && t('app:loading')}
        {shown &&
          (shown.sessions === 0
            ? t('attendanceReports:sessions.none')
            : t('attendanceReports:sessions.count', { count: shown.sessions }))}
      </p>
      {shown && shown.sessions > 0 && (
        <>
          <Summary summary={shown} />
          <SaveFiles
            reports={[
              {
                name: t('reports:save.summary'),
                formats: SummaryFormat.options,
                path: '/reports/attendance/summary/file',
                asked,
              },
              {
                name: t('attendanceReports:save.people'),
                formats: ReportFormat.options,
                path: '/reports/attendance/people/file',
                asked: { ...asked, missedInARow, order },
              },
              {
                name: t('attendanceReports:save.sessions'),
                formats: ReportFormat.options,
                path: '/reports/attendance/sessions/file',
                asked,
              },
            ]}
          />
          <Tabs
            name={t('attendanceReports:lists')}
            tabs={(['people', 'sessions'] as const).map((list) => ({
              to: changed({ list }),
              label: t(`attendanceReports:${list}.title`),
              isOpen: address.list === list,
            }))}
          />
          {address.list === 'people' ? (
            <AttendingPeople asked={asked} address={address} />
          ) : (
            <AttendedSessions asked={asked} address={address} />
          )}
        </>
      )}
      <RateExplained />
    </Page>
  );
}

function Summary({ summary }: { summary: AttendanceSummary }) {
  const { t } = useTranslation();
  const sectionName = useSectionNames();
  const shownRate = useShownRate();
  const numbers = useNumberColumns();
  const { total, bySection, byProgram } = summary;
  const tables = [
    {
      name: t('people:fields.sectionId'),
      rows: bySection.map(({ sectionId, ...one }) => ({
        ...one,
        id: sectionId ?? 'none',
        label: sectionId ? sectionName(sectionId) : t('reports:summary.noSection'),
      })),
    },
    {
      name: t('attendance:fields.programId'),
      rows: byProgram.map(({ program: { id, name }, ...one }) => ({ ...one, id, label: name })),
    },
  ];
  return (
    <section className={styles.part}>
      <h2>{t('attendanceReports:summary.title')}</h2>
      <Facts
        facts={[
          [t('attendanceReports:summary.rate'), shownRate(total)],
          [t('attendanceReports:sessions.title'), summary.sessions],
        ]}
      />
      {tables.map(({ name, rows }) => (
        <Table
          key={name}
          name={t('reports:summary.by', { name })}
          rows={[...rows, { ...total, id: 'total', label: t('reports:summary.total') }]}
          rowKey={({ id }) => id}
          columns={[{ label: name, cell: ({ label }) => label }, ...numbers]}
        />
      ))}
    </section>
  );
}
