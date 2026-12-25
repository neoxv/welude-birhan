import { useTranslation } from 'react-i18next';
import { shortcutsFor } from '../../app/features.ts';
import { useDates } from '../../dates.ts';
import { CardLinks } from '../../ui/card-links.tsx';
import { Page } from '../../ui/page.tsx';
import { FollowUpOverview } from '../follow-up/overview.tsx';
import { useAccess, useSession } from '../identity/session.ts';
import styles from './home.module.css';

export function HomePage() {
  const { t, i18n } = useTranslation();
  const { user } = useSession();
  const { showDate, today } = useDates();
  const shortcuts = shortcutsFor(useAccess());
  const roles = new Intl.ListFormat(i18n.language).format(
    user.roles.map((role) => t(`identity:roles.${role}`)),
  );
  return (
    <Page title={t('home:welcome', { username: user.username })}>
      <div className={styles.today}>
        <p>{t('home:today', { date: showDate(today) })}</p>
        <p>{user.roles.length > 0 ? t('home:signedInAs', { roles }) : t('home:noRoles')}</p>
      </div>
      {shortcuts.length > 0 && (
        <section className={styles.shortcuts} aria-labelledby="shortcuts">
          <h2 id="shortcuts">{t('home:shortcuts.title')}</h2>
          <CardLinks
            heading="h3"
            links={shortcuts.map(({ to, title, about, icon }) => ({
              to,
              title: t(title),
              about: t(about),
              icon,
            }))}
          />
        </section>
      )}
      <FollowUpOverview />
    </Page>
  );
}
