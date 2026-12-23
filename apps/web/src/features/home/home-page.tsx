import { useTranslation } from 'react-i18next';
import { Page } from '../../ui/page.tsx';
import { useSession } from '../identity/session.ts';

export function HomePage() {
  const { t, i18n } = useTranslation();
  const { user } = useSession();
  const roles = new Intl.ListFormat(i18n.language).format(
    user.roles.map((role) => t(`identity:roles.${role}`)),
  );
  return (
    <Page title={t('home:welcome', { username: user.username })}>
      <p>{t('home:signedInAs', { roles })}</p>
    </Page>
  );
}
