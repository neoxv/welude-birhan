import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { SessionDetails, type SessionPeople } from '@wbssms/shared/attendance';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useParams } from 'react-router';
import { request } from '../../api.ts';
import { useDates } from '../../dates.ts';
import { BackLink } from '../../ui/back-link.tsx';
import { Button, ButtonLink } from '../../ui/button.tsx';
import { Facts } from '../../ui/facts.tsx';
import { Failure } from '../../ui/failure.tsx';
import { Page } from '../../ui/page.tsx';
import { Table } from '../../ui/table.tsx';
import { useAccess } from '../identity/session.ts';
import {
  sessionPeopleQuery,
  sessionQuery,
  sessionsKey,
  takesAttendance,
  useAudience,
} from './attendance.ts';
import styles from './attendance.module.css';
import { CheckInByName } from './check-in-by-name.tsx';
import { CloseSession } from './close-session.tsx';
import { ClosedOn, PeopleOfClosed } from './closed-session.tsx';
import { AttendanceMark, SessionState } from './marks.tsx';
import { type PersonAt, usePersonColumns } from './columns.tsx';
import { EnteredLater, LaterEntry } from './later-entry.tsx';

/** One Session: what it is, who has come and, on its Roster, who has not. It follows by itself. */
export function SessionPage() {
  const { t } = useTranslation();
  const { id = '' } = useParams();
  const { data: session, error, refetch } = useQuery(sessionQuery(id));

  return (
    <Page
      title={session?.program.name ?? t('attendance:session.title')}
      actions={<BackLink to="/attendance/sessions">{t('attendance:sessions.all')}</BackLink>}
    >
      {error && <Failure error={error} onRetry={() => void refetch()} />}
      {!session && !error && <p>{t('app:loading')}</p>}
      {session && <Session session={session} />}
    </Page>
  );
}

function Session({ session }: { session: SessionDetails }) {
  const { t } = useTranslation();
  const { showMoment } = useDates();
  const audienceOf = useAudience();
  const queryClient = useQueryClient();
  const { from, until, timing } = session.attendance;
  const times = { from: showMoment(from), until: showMoment(until) };
  const people = useQuery(sessionPeopleQuery(session.id));
  const [hasJustClosed, setHasJustClosed] = useState(false);
  const open = useMutation({
    mutationFn: () => request(SessionDetails, 'POST', `/attendance/sessions/${session.id}/open`),
    // Also after a refusal: then someone else has just opened it.
    onSettled: () => queryClient.invalidateQueries({ queryKey: sessionsKey }),
  });

  /** Excused and Absent, or one number for whoever may not know which. */
  const notHere = ({ didNotCome, excused }: NonNullable<SessionDetails['closing']>) =>
    excused === null
      ? [{ label: t('attendance:closing.didNotCome'), count: didNotCome }]
      : [
          { label: t('attendance:statuses.excused'), count: excused },
          { label: t('attendance:statuses.absent'), count: didNotCome - excused },
        ];

  return (
    <>
      <Facts
        framed
        facts={[
          [t('attendance:fields.startsAt'), showMoment(session.startsAt)],
          [t('attendance:fields.location'), session.location],
          [t('attendance:programs.audience'), audienceOf(session.program)],
          [t('attendance:fields.state'), <SessionState session={session} />],
        ]}
      />
      {session.state === 'scheduled' && timing !== 'during' && (
        <p>
          {timing === 'before'
            ? t('attendance:session.opensLater', times)
            : t('attendance:session.neverOpened', times)}
        </p>
      )}
      {session.state === 'open' && timing !== 'during' && !session.enteredLater && (
        <p>{t('attendance:session.over', times)}</p>
      )}
      <EnteredLater session={session} />
      <ClosedOn session={session} hasJustClosed={hasJustClosed} />
      {session.state === 'scheduled' && timing === 'during' && (
        <div className={styles.part}>
          <p>{t('attendance:session.notOpenYet')}</p>
          <div>
            <Button look="main" busy={open.isPending} onClick={() => open.mutate()}>
              {t('attendance:session.open')}
            </Button>
          </div>
        </div>
      )}
      {open.error && <Failure error={open.error} />}
      <dl className={styles.counts} aria-label={t('attendance:session.counts')}>
        {[
          { label: t('attendance:statuses.present'), count: session.present },
          { label: t('attendance:statuses.late'), count: session.late },
          ...(session.closing
            ? // At an open Program nobody can be either.
              session.program.sectionIds
              ? notHere(session.closing)
              : []
            : [{ label: t('attendance:session.missing'), count: session.missing }]),
        ].map(
          ({ label, count }) =>
            count !== null && (
              <div key={label}>
                <dt>{label}</dt>
                <dd>{count}</dd>
              </div>
            ),
        )}
      </dl>
      {takesAttendance(session) && (
        <div>
          <ButtonLink look="main" to="scan">
            {t('attendance:scanner.open')}
          </ButtonLink>
        </div>
      )}
      {takesAttendance(session) && (
        <CheckInByName sessionId={session.id} people={people.data?.items ?? []} />
      )}
      <LaterEntry session={session} people={people.data?.items ?? []} />
      {session.state === 'open' && (
        <CloseSession session={session} onClosed={() => setHasJustClosed(true)} />
      )}
      {people.error && <Failure error={people.error} onRetry={() => void people.refetch()} />}
      {!people.data && !people.error && <p>{t('app:loading')}</p>}
      {people.data &&
        (session.closing ? (
          <PeopleOfClosed session={session} people={people.data} />
        ) : (
          <PeopleAt session={session} people={people.data} />
        ))}
    </>
  );
}

function PeopleAt({ session, people }: { session: SessionDetails; people: SessionPeople }) {
  const { t } = useTranslation();
  const { showMoment } = useDates();
  const access = useAccess();
  const { items, withheld } = people;
  const latestFirst = (a: PersonAt, b: PersonAt) =>
    b.record!.recordedAt.localeCompare(a.record!.recordedAt);
  const here = items.filter(({ record }) => record?.method).sort(latestFirst);
  const missing = items.filter(({ isExpected, record }) => isExpected && !record);

  const { name, number, section, method } = usePersonColumns();

  return (
    <>
      {withheld > 0 && (
        <p>
          {takesAttendance(session) || access.mayAnywhere('basic_details.view')
            ? t('attendance:session.otherSections', { count: withheld })
            : t('attendance:session.namesWithheld')}
        </p>
      )}
      {/* If some are not named, it would be wrong to say that nobody came. */}
      {(here.length > 0 || withheld === 0) && (
        <section className={styles.part}>
          <h2>{t('attendance:session.here')}</h2>
          {here.length === 0 ? (
            <p>{t('attendance:session.nobodyHere')}</p>
          ) : (
            <Table
              name={t('attendance:session.here')}
              stacked
              rows={here}
              rowKey={({ person }) => person.id}
              columns={[
                name,
                {
                  label: t('attendance:fields.status'),
                  cell: ({ record }) => (
                    <AttendanceMark status={record!.status}>
                      {t('attendance:session.statusAt', {
                        status: t(`attendance:statuses.${record!.status}`),
                        time: showMoment(record!.recordedAt),
                      })}
                    </AttendanceMark>
                  ),
                },
                number,
                section,
                method,
              ]}
            />
          )}
        </section>
      )}
      {session.program.sectionIds && missing.length > 0 && (
        <section className={styles.part}>
          <h2>{t('attendance:session.missing')}</h2>
          <Table
            name={t('attendance:session.missing')}
            stacked
            rows={missing}
            rowKey={({ person }) => person.id}
            columns={[name, number, section]}
          />
        </section>
      )}
    </>
  );
}
