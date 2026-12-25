import { useTranslation } from 'react-i18next';
import type { To } from 'react-router';
import { ButtonLink } from './button.tsx';
import styles from './pages.module.css';

interface Props {
  page: number;
  /** How many there are. With one, nothing is shown. */
  pages: number;
  /** Where another page is, such as `?page=2`. */
  addressOf: (page: number) => To;
}

/** Leads through a long list, one page at a time. */
export function Pages({ page, pages, addressOf }: Props) {
  const { t } = useTranslation();
  if (pages <= 1 && page <= 1) return null;
  return (
    <nav aria-label={t('people:list.pages')} className={styles.pages}>
      {page > 1 && <ButtonLink to={addressOf(page - 1)}>{t('people:list.previous')}</ButtonLink>}
      <span>{t('people:list.page', { page, pages })}</span>
      {page < pages && <ButtonLink to={addressOf(page + 1)}>{t('people:list.next')}</ButtonLink>}
    </nav>
  );
}
