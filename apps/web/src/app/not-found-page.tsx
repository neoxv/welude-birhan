import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';
import { Page } from '../ui/page.tsx';

export function NotFoundPage() {
  const { t } = useTranslation();
  return (
    <Page title={t('app:notFound.title')}>
      <p>{t('app:notFound.explanation')}</p>
      <p>
        <Link to="/">{t('app:goHome')}</Link>
      </p>
    </Page>
  );
}
