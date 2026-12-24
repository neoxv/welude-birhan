import { useQuery } from '@tanstack/react-query';
import { type AttendanceReport, PeopleOrder } from '@wbssms/shared/attendance-reports';
import { fullName } from '@wbssms/shared/people';
import { useTranslation } from 'react-i18next';
import { Link, useNavigate } from 'react-router';
import { useDates } from '../../dates.ts';
import { Failure } from '../../ui/failure.tsx';
import { Pages } from '../../ui/pages.tsx';
import { SelectField } from '../../ui/select-field.tsx';
import { Table } from '../../ui/table.tsx';
import { useAccess } from '../identity/session.ts';
import { useSectionNames } from '../people/people.ts';
import {
  peopleAttendanceQuery,
  sessionAttendanceQuery,
  type useAttendanceAddress,
} from './attendance.ts';
import { useNumberColumns } from './attendance-numbers.tsx';
import styles from './reports.module.css';

interface Props {
  asked: AttendanceReport;
  address: ReturnType<typeof useAttendanceAddress>;
}

const pagesOf = ({ total, pageSize }: { total: number; pageSize: number }) =>
  Math.max(1, Math.ceil(total / pageSize));

/** Each person with their rate, and who stays away. */
export function AttendingPeople({ asked, address }: Props) {
  const { t } = useTranslation();
  const { showDate } = useDates();
  const navigate = useNavigate();
  const sectionName = useSectionNames();
  const numbers = useNumberColumns();
  const { missedInARow, order, page, changed } = address;
  const { data, error, refetch, isPlaceholderData } = useQuery(
    peopleAttendanceQuery({ ...asked, missedInARow, order, page }),
  );
  const atLeast = [...new Set([2, 3, 4, 6, 8, 12, missedInARow ?? 2])].sort((a, b) => a - b);
  const shown = isPlaceholderData ? undefined : data;

  return (
    <section className={styles.part}>
      <h2>{t('attendanceReports:people.title')}</h2>
      <div className={styles.fields}>
        <SelectField
          label={t('attendanceReports:people.missedInARow')}
          name="missedInARow"
          value={missedInARow ?? ''}
          emptyOption={t('attendanceReports:people.everyone')}
          options={atLeast.map((count) => ({
            value: String(count),
            label: t('attendanceReports:people.atLeast', { count }),
          }))}
          hint={t('attendanceReports:people.missedHint')}
          onChange={(event) => void navigate(changed({ missedInARow: event.target.value }))}
        />
        <SelectField
          label={t('attendanceReports:people.order')}
          name="order"
          value={order}
          options={PeopleOrder.options.map((value) => ({
            value,
            label: t(`attendanceReports:people.orders.${value}`),
          }))}
          onChange={(event) => void navigate(changed({ order: event.target.value }))}
        />
      </div>
      {error && <Failure error={error} onRetry={() => void refetch()} />}
      <p role="status">
        {!shown && !error && t('app:loading')}
        {shown &&
          (shown.total === 0
            ? t('attendanceReports:people.none')
            : t('reports:list.count', { count: shown.total }))}
      </p>
      {shown && shown.total > 0 && (
        <>
          <Table
            name={t('reports:names.attendance_people')}
            stacked
            rows={shown.items}
            rowKey={({ person }) => person.id}
            columns={[
              {
                label: t('people:fields.name'),
                cell: ({ person, mayOpen }) =>
                  mayOpen ? (
                    <Link to={`/members/${person.id}/attendance?from=${asked.from}&to=${asked.to}`}>
                      {fullName(person)}
                    </Link>
                  ) : (
                    fullName(person)
                  ),
              },
              {
                label: t('people:fields.sectionId'),
                cell: ({ person: { sectionId } }) =>
                  sectionId ? sectionName(sectionId) : t('reports:summary.noSection'),
              },
              {
                label: t('membership:fields.status'),
                cell: ({ person: { status } }) => status && t(`membership:statuses.${status}`),
              },
              ...numbers,
              {
                label: t('attendanceReports:people.missedInARow'),
                cell: (one) => one.missedInARow,
              },
              {
                label: t('attendanceReports:people.lastCameOn'),
                cell: ({ lastCameOn }) =>
                  lastCameOn ? showDate(lastCameOn) : t('attendanceReports:history.never'),
              },
            ]}
          />
          <Pages
            page={page}
            pages={pagesOf(shown)}
            addressOf={(other) => changed({ page: other })}
          />
          <p className={styles.soft}>{t('attendanceReports:people.standing')}</p>
        </>
      )}
    </section>
  );
}

/** Each closed Session with its numbers. */
export function AttendedSessions({ asked, address: { page, changed } }: Props) {
  const { t } = useTranslation();
  const access = useAccess();
  const { showMoment } = useDates();
  const numbers = useNumberColumns();
  const { data, error, refetch, isPlaceholderData } = useQuery(
    sessionAttendanceQuery({ ...asked, page }),
  );
  const shown = isPlaceholderData ? undefined : data;
  // As the API decides who may open a Session.
  const mayOpen = (sectionIds: string[] | null) =>
    access.may('sessions.run') ||
    !!sectionIds?.some((sectionId) => access.may('sessions.run', { sectionId }));

  return (
    <section className={styles.part}>
      <h2>{t('attendanceReports:sessions.title')}</h2>
      {error && <Failure error={error} onRetry={() => void refetch()} />}
      {!shown && !error && <p role="status">{t('app:loading')}</p>}
      {shown && (
        <>
          <Table
            name={t('reports:names.attendance_sessions')}
            stacked
            rows={shown.items}
            rowKey={({ id }) => id}
            columns={[
              {
                label: t('attendance:fields.startsAt'),
                cell: ({ id, startsAt, program }) =>
                  mayOpen(program.sectionIds) ? (
                    <Link to={`/attendance/sessions/${id}`}>{showMoment(startsAt)}</Link>
                  ) : (
                    showMoment(startsAt)
                  ),
              },
              { label: t('attendance:fields.programId'), cell: ({ program }) => program.name },
              ...numbers,
            ]}
          />
          <Pages
            page={page}
            pages={pagesOf(shown)}
            addressOf={(other) => changed({ page: other })}
          />
        </>
      )}
    </section>
  );
}
