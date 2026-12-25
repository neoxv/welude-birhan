import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import styles from './page.module.css';

interface Props {
  title: string;
  /** Buttons that belong to the page as a whole. */
  actions?: ReactNode;
  children: ReactNode;
}

/** A page inside the shell: its heading, its browser title and its content. */
export function Page({ title, actions, children }: Props) {
  const { t } = useTranslation();
  return (
    <div className={styles.page}>
      <title>{t('app:pageTitle', { page: title })}</title>
      <div className={styles.heading}>
        <h1>{title}</h1>
        {actions && <div className={styles.actions}>{actions}</div>}
      </div>
      {children}
    </div>
  );
}
