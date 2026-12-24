import { useQuery } from '@tanstack/react-query';
import { SessionState } from '@wbssms/shared/attendance';
import { daysAfter, IsoDate, startOfWeek } from '@wbssms/shared/calendar';
import { useTranslation } from 'react-i18next';
import { Link, useLocation, useSearchParams } from 'react-router';
import { useDates } from '../../dates.ts';
import { Failure } from '../../ui/failure.tsx';
import { Notice } from '../../ui/notice.tsx';
import { Page } from '../../ui/page.tsx';
import { SelectField } from '../../ui/select-field.tsx';
import { Table } from '../../ui/table.tsx';
import { leftOpenQuery, programsQuery, useStateNames, weekQuery } from './attendance.ts';
import styles from './attendance.module.css';
import { LeftOpen } from './left-open.tsx';

/** Goes with the address of a week to say how many Sessions have just been set up. */
export interface JustCreated {
  created: number;
}

export function SessionsPage() {
  const { t } = useTranslation();
  const { state } = useLocation() as { state: JustCreated | null };
  const { isPending } = useQuery(leftOpenQuery);

  return (
    <Page
      title={t('attendance:sessions.title')}
      actions={<Link to="/attendance/sessions/new">{t('attendance:sessions.add')}</Link>}
    >
      <Notice>
        {state ? t('attendance:sessions.created', { count: state.created }) : undefined}
      </Notice>
      <LeftOpen />
      {/* Not before those above, which would push the week away from under the pointer. */}
      {isPending ? <p>{t('app:loading')}</p> : <Week />}
    </Page>
  );
}

/** The Sessions of one week. The address holds the week and the filters. */
function Week() {
  const { t } = useTranslation();
  const { today, showDate, showMoment } = useDates();
  const [parameters, setParameters] = useSearchParams();
  const asked = IsoDate.safeParse(parameters.get('week')).data;
  const monday = startOfWeek(asked ?? today);
  const { data, error, refetch } = useQuery(weekQuery(monday));
  const programs = useQuery(programsQuery);
  const stateName = useStateNames();

  const filter = { program: parameters.get('program'), state: parameters.get('state') };
  const shown = data?.items.filter(
    (session) =>
      (!filter.program || session.program.id === filter.program) &&
      (!filter.state || session.state === filter.state),
  );
  const changed = (name: string, value: string) => {
    const next = new URLSearchParams(parameters);
    if (value) next.set(name, value);
    else next.delete(name);
    return next;
  };
  const toWeek = (day: IsoDate) => `?${changed('week', day)}`;

  return (
    <>
      <nav aria-label={t('attendance:sessions.weeks')} className={styles.links}>
        <Link to={toWeek(daysAfter(monday, -7))}>{t('attendance:sessions.previous')}</Link>
        <Link to={toWeek(startOfWeek(today))}>{t('attendance:sessions.thisWeek')}</Link>
        <Link to={toWeek(daysAfter(monday, 7))}>{t('attendance:sessions.next')}</Link>
      </nav>
      <h2>
        {t('attendance:sessions.week', {
          from: showDate(monday),
          to: showDate(daysAfter(monday, 6)),
        })}
      </h2>
      <div className={styles.filters}>
        <SelectField
          label={t('attendance:fields.programId')}
          name="program"
          value={filter.program ?? ''}
          emptyOption={t('attendance:sessions.allPrograms')}
          options={(programs.data?.items ?? []).map(({ id, name }) => ({ value: id, label: name }))}
          onChange={(event) => setParameters(changed('program', event.target.value))}
        />
        <SelectField
          label={t('attendance:fields.state')}
          name="state"
          value={filter.state ?? ''}
          emptyOption={t('attendance:sessions.allStates')}
          options={SessionState.options.map((value) => ({
            value,
            label: t(`attendance:states.${value}`),
          }))}
          onChange={(event) => setParameters(changed('state', event.target.value))}
        />
      </div>
      {error && <Failure error={error} onRetry={() => void refetch()} />}
      <p role="status">
        {!data && !error && t('app:loading')}
        {shown &&
          (shown.length === 0
            ? t('attendance:sessions.empty')
            : t('attendance:sessions.count', { count: shown.length }))}
      </p>
      {shown && shown.length > 0 && (
        <Table
          name={t('attendance:sessions.title')}
          rows={shown}
          rowKey={({ id }) => id}
          columns={[
            {
              label: t('attendance:fields.startsAt'),
              cell: ({ id, startsAt }) => (
                <Link className={styles.when} to={`/attendance/sessions/${id}`}>
                  {showMoment(startsAt)}
                </Link>
              ),
            },
            { label: t('attendance:fields.programId'), cell: ({ program }) => program.name },
            { label: t('attendance:fields.location'), cell: ({ location }) => location },
            {
              label: t('attendance:fields.state'),
              cell: stateName,
            },
            {
              label: t('attendance:sessions.came'),
              cell: ({ present, late }) => present + late,
            },
          ]}
        />
      )}
    </>
  );
}
