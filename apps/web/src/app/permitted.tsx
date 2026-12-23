import { useTranslation } from 'react-i18next';
import { Link, Outlet } from 'react-router';
import { useAccess } from '../features/identity/session.ts';
import { Page } from '../ui/page.tsx';
import { mayOpen, type Needs } from './features.ts';

/** Shows the page inside it to users who may open it. The API decides about the data by itself. */
export function Permitted(page: Needs) {
  return mayOpen(page, useAccess()) ? <Outlet /> : <NoAccessPage />;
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
