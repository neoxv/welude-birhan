import { useTranslation } from 'react-i18next';
import { useDates } from '../../dates.ts';
import { Page } from '../../ui/page.tsx';
import { useSession } from '../identity/session.ts';

export function HomePage() {
  const { t, i18n } = useTranslation();
  const { user } = useSession();
  const { showDate, today } = useDates();
  const roles = new Intl.ListFormat(i18n.language).format(
    user.roles.map((role) => t(`identity:roles.${role}`)),
  );
  return (
    <Page title={t('home:welcome', { username: user.username })}>
      <p>{t('home:today', { date: showDate(today) })}</p>
      <p>{t('home:signedInAs', { roles })}</p>
    </Page>
  );
}
