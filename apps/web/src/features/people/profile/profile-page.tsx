import { useQuery } from '@tanstack/react-query';
import { fullName, type PersonProfile } from '@wbssms/shared/people';
import { useTranslation } from 'react-i18next';
import { Link, NavLink, useLocation, useParams } from 'react-router';
import { profileTabs } from '../../../app/features.ts';
import { NotFoundPage } from '../../../app/not-found-page.tsx';
import { Failure } from '../../../ui/failure.tsx';
import { Notice } from '../../../ui/notice.tsx';
import { Page } from '../../../ui/page.tsx';
import { Missing } from '../../family/missing.tsx';
import { useAccess } from '../../identity/session.ts';
import { personQuery, useSectionNames } from '../people.ts';
import styles from '../people.module.css';

/** Goes with the address of a profile to say that the person has just been registered. */
export const JUST_REGISTERED = { justRegistered: true };

/** One person. The tabs come from the features that know something about people. */
export function ProfilePage() {
  const { t } = useTranslation();
  const { id = '' } = useParams();
  const { data: person, error, refetch } = useQuery(personQuery(id));

  if (person) return <Profile person={person} />;
  return (
    <Page title={t('people:profile.title')}>
      {error ? <Failure error={error} onRetry={() => void refetch()} /> : <p>{t('app:loading')}</p>}
      <Link to="/members">{t('people:list.all')}</Link>
    </Page>
  );
}

function Profile({ person }: { person: PersonProfile }) {
  const { t } = useTranslation();
  const access = useAccess();
  const { tab: path } = useParams();
  const { state } = useLocation() as { state: Partial<typeof JUST_REGISTERED> | null };
  const tabs = profileTabs.filter(({ needs }) => access.may(needs, person));
  const open = path ? tabs.find((tab) => tab.path === path) : tabs[0];
  if (!open) return <NotFoundPage />;
  const Content = open.content;

  return (
    <Page title={fullName(person)} actions={<Link to="/members">{t('people:list.all')}</Link>}>
      <Notice>{state?.justRegistered ? t('people:register.done') : undefined}</Notice>
      <Standing person={person} />
      <Missing details={person.missing} />
      <nav aria-label={t('people:profile.tabs')} className={styles.tabs}>
        {tabs.map((tab, index) => (
          <NavLink
            key={tab.path}
            to={index === 0 ? `/members/${person.id}` : `/members/${person.id}/${tab.path}`}
            end
          >
            {t(tab.label)}
          </NavLink>
        ))}
      </nav>
      <section className={styles.content} aria-label={t(open.label)}>
        <Content person={person} />
      </section>
    </Page>
  );
}

function Standing({ person: { isLearner, sectionId } }: { person: PersonProfile }) {
  const { t } = useTranslation();
  const sectionName = useSectionNames();
  const noSection = isLearner ? t('people:section.none') : t('people:section.notNeeded');
  return (
    <div className={styles.standing}>
      {isLearner && (
        <>
          <span className={styles.learner}>{t('people:learner')}</span>
          <span>{t('people:noMemberNumber')}</span>
        </>
      )}
      <span>{sectionId ? sectionName(sectionId) : noSection}</span>
    </div>
  );
}
