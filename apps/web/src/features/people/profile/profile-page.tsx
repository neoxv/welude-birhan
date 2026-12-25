import { useQuery } from '@tanstack/react-query';
import { fullName, type PersonProfile } from '@wbssms/shared/people';
import { useTranslation } from 'react-i18next';
import { Navigate, useLocation, useParams } from 'react-router';
import { profileTabs } from '../../../app/features.ts';
import { NotFoundPage } from '../../../app/not-found-page.tsx';
import { Badge } from '../../../ui/badge.tsx';
import { BackLink } from '../../../ui/back-link.tsx';
import { ButtonLink } from '../../../ui/button.tsx';
import { Failure } from '../../../ui/failure.tsx';
import { Notice } from '../../../ui/notice.tsx';
import { Page } from '../../../ui/page.tsx';
import { Tabs } from '../../../ui/tabs.tsx';
import { isOnlyRelative } from '../../duplicates/duplicates.ts';
import { Missing } from '../../family/missing.tsx';
import { useAccess } from '../../identity/session.ts';
import { StatusBadge } from '../status-badge.tsx';
import { personQuery, useSectionNames } from '../people.ts';
import styles from '../people.module.css';

/** Goes with the address of a profile to say that the person has just been registered. */
export const justRegistered = (memberNumber?: string) => ({
  justRegistered: true,
  ...(memberNumber && { memberNumber }),
});

/** One person. The tabs come from the features that know something about people. */
export function ProfilePage() {
  const { t } = useTranslation();
  const { id = '', tab } = useParams();
  const { data: person, error, refetch } = useQuery(personQuery(id));

  // It was asked for by the id of another record, which was joined with this one.
  if (person && person.id !== id) {
    return <Navigate to={`/members/${person.id}${tab ? `/${tab}` : ''}`} replace />;
  }
  if (person) return <Profile person={person} />;
  return (
    <Page title={t('people:profile.title')}>
      {error ? <Failure error={error} onRetry={() => void refetch()} /> : <p>{t('app:loading')}</p>}
      <BackLink to="/members">{t('people:list.all')}</BackLink>
    </Page>
  );
}

function Profile({ person }: { person: PersonProfile }) {
  const { t } = useTranslation();
  const access = useAccess();
  const { tab: path } = useParams();
  const { state } = useLocation() as { state: Partial<ReturnType<typeof justRegistered>> | null };
  const tabs = profileTabs.filter(({ needs }) => access.may(needs, person));
  const open = path ? tabs.find((tab) => tab.path === path) : tabs[0];
  if (!open) return <NotFoundPage />;
  const Content = open.content;
  const registered = state?.memberNumber
    ? t('membership:registered', { memberNumber: state.memberNumber })
    : t('people:register.done');

  return (
    <Page
      title={fullName(person)}
      actions={
        <>
          {isOnlyRelative(person) && access.may('people.register', person) && (
            <ButtonLink look="main" to={`/members/new?as=${person.id}`}>
              {t('people:register.thisPerson')}
            </ButtonLink>
          )}
          <BackLink to="/members">{t('people:list.all')}</BackLink>
        </>
      }
    >
      <Notice>{state?.justRegistered ? registered : undefined}</Notice>
      <Standing person={person} />
      <Missing details={person.missing} />
      <Tabs
        name={t('people:profile.tabs')}
        tabs={tabs.map((tab, index) => ({
          to: index === 0 ? `/members/${person.id}` : `/members/${person.id}/${tab.path}`,
          label: t(tab.label),
          isOpen: tab === open,
        }))}
      />
      <section className={styles.content} aria-label={t(open.label)}>
        <Content person={person} />
      </section>
    </Page>
  );
}

function Standing({ person }: { person: PersonProfile }) {
  const { isLearner, isFormerLearner, sectionId, memberNumber, category, status } = person;
  const { t } = useTranslation();
  const sectionName = useSectionNames();
  const noSection = isLearner ? t('people:section.none') : t('people:section.notNeeded');
  return (
    <div className={styles.standing}>
      {(isLearner || isFormerLearner) && (
        <>
          <span className={styles.badge}>
            {t(isLearner ? 'people:learner' : 'people:formerLearner')}
          </span>
          <span>{t('people:noMemberNumber')}</span>
        </>
      )}
      {memberNumber && <strong className={styles.badge}>{memberNumber}</strong>}
      {category && <Badge>{t(`membership:categories.${category}`)}</Badge>}
      {status && <StatusBadge status={status} />}
      <Badge>{sectionId ? sectionName(sectionId) : noSection}</Badge>
    </div>
  );
}
