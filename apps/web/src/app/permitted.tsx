import type { Permission } from '@wbssms/shared/access';
import { useTranslation } from 'react-i18next';
import { Link, Outlet } from 'react-router';
import { useAccess } from '../features/identity/session.ts';
import { Page } from '../ui/page.tsx';
import { mayOpen } from './features.ts';

/** Shows the page inside it to users who may open it. The API decides about the data by itself. */
export function Permitted({ needs }: { needs: readonly Permission[] }) {
  return mayOpen({ needs }, useAccess()) ? <Outlet /> : <NoAccessPage />;
}

function NoAccessPage() {
  const { t } = useTranslation();
  return (
    <Page title={t('app:noAccess.title')}>
      <p>{t('app:noAccess.explanation')}</p>
      <p>
        <Link to="/">{t('app:goHome')}</Link>
      </p>
    </Page>
  );
}
