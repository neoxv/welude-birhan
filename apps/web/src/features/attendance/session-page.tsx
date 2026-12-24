import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { SessionDetails, type SessionPeople } from '@wbssms/shared/attendance';
import { fullName } from '@wbssms/shared/people';
import { useTranslation } from 'react-i18next';
import { Link, useParams } from 'react-router';
import { request } from '../../api.ts';
import { useDates } from '../../dates.ts';
import { Button, ButtonLink } from '../../ui/button.tsx';
import { Facts } from '../../ui/facts.tsx';
import { Failure } from '../../ui/failure.tsx';
import { Page } from '../../ui/page.tsx';
import { Table } from '../../ui/table.tsx';
import { useAccess } from '../identity/session.ts';
import { useSectionNames } from '../people/people.ts';
import {
  sessionPeopleQuery,
  sessionQuery,
  sessionsKey,
  takesAttendance,
  useAudience,
} from './attendance.ts';
import styles from './attendance.module.css';
import { CheckInByName } from './check-in-by-name.tsx';

/** One Session: what it is, who has come and, on its Roster, who has not. It follows by itself. */
export function SessionPage() {
  const { t } = useTranslation();
  const { id = '' } = useParams();
  const { data: session, error, refetch } = useQuery(sessionQuery(id));

  return (
    <Page
      title={session?.program.name ?? t('attendance:session.title')}
      actions={<Link to="/attendance/sessions">{t('attendance:sessions.all')}</Link>}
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
  const open = useMutation({
    mutationFn: () => request(SessionDetails, 'POST', `/attendance/sessions/${session.id}/open`),
    // Also after a refusal: then someone else has just opened it.
    onSettled: () => queryClient.invalidateQueries({ queryKey: sessionsKey }),
  });

  return (
    <>
      <div className={styles.facts}>
        <Facts
          facts={[
            [t('attendance:fields.startsAt'), showMoment(session.startsAt)],
            [t('attendance:fields.location'), session.location],
          ]}
        />
        <Facts
          facts={[
            [t('attendance:programs.audience'), audienceOf(session.program)],
            [t('attendance:fields.state'), t(`attendance:states.${session.state}`)],
          ]}
        />
      </div>
      {session.state === 'scheduled' && timing !== 'during' && (
        <p>
          {timing === 'before'
            ? t('attendance:session.opensLater', times)
            : t('attendance:session.neverOpened', times)}
        </p>
      )}
      {session.state === 'open' && timing !== 'during' && (
        <p>{t('attendance:session.over', times)}</p>
      )}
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
          { label: t('attendance:session.missing'), count: session.missing },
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
      {people.error && <Failure error={people.error} onRetry={() => void people.refetch()} />}
      {!people.data && !people.error && <p>{t('app:loading')}</p>}
      {people.data && <PeopleAt session={session} people={people.data} />}
    </>
  );
}

function PeopleAt({ session, people }: { session: SessionDetails; people: SessionPeople }) {
  const { t } = useTranslation();
  const { showMoment } = useDates();
  const access = useAccess();
  const sectionName = useSectionNames();
  const { items, withheld } = people;
  type Item = (typeof items)[number];
  const latestFirst = (a: Item, b: Item) =>
    b.record!.recordedAt.localeCompare(a.record!.recordedAt);
  const here = items.filter(({ record }) => record?.method).sort(latestFirst);
  const missing = items.filter(({ isExpected, record }) => isExpected && !record);

  const name = {
    label: t('attendance:fields.name'),
    cell: ({ person }: Item) => fullName(person),
  };
  const number = {
    label: t('attendance:session.number'),
    cell: ({ person }: Item) => person.memberNumber ?? t('people:learner'),
  };
  const section = {
    label: t('people:fields.sectionId'),
    cell: ({ person }: Item) =>
      person.sectionId ? sectionName(person.sectionId) : t('people:section.none'),
  };

  return (
    <>
      {withheld > 0 && (
        <p>
          {takesAttendance(session) || access.mayAnywhere('basic_details.view')
            ? t('attendance:session.otherSections', { count: withheld })
            : t('attendance:session.namesWithheld')}
        </p>
      )}
      <section className={styles.part}>
        <h2>{t('attendance:session.here')}</h2>
        {here.length === 0 ? (
          <p>{t('attendance:session.nobodyHere')}</p>
        ) : (
          <Table
            name={t('attendance:session.here')}
            rows={here}
            rowKey={({ person }) => person.id}
            columns={[
              name,
              {
                label: t('attendance:fields.status'),
                cell: ({ record }) =>
                  t('attendance:session.statusAt', {
                    status: t(`attendance:statuses.${record!.status}`),
                    time: showMoment(record!.recordedAt),
                  }),
              },
              number,
              section,
              {
                label: t('attendance:fields.method'),
                cell: ({ record }) =>
                  record!.reason
                    ? t('attendance:session.byName', {
                        reason: t(`attendance:reasons.${record!.reason}`),
                        username: record!.recordedBy,
                      })
                    : t('attendance:session.byCard', { username: record!.recordedBy }),
              },
            ]}
          />
        )}
      </section>
      {session.program.sectionIds && missing.length > 0 && (
        <section className={styles.part}>
          <h2>{t('attendance:session.missing')}</h2>
          <Table
            name={t('attendance:session.missing')}
            rows={missing}
            rowKey={({ person }) => person.id}
            columns={[name, number, section]}
          />
        </section>
      )}
    </>
  );
}
