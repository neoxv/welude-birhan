import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Logo } from '../../ui/logo.tsx';
import styles from './school-screen.module.css';

/** A page outside the shell: the school on the left, and one thing to do on the right. */
export function SchoolScreen({ title, children }: { title: string; children: ReactNode }) {
  const { t } = useTranslation();
  return (
    <div className={styles.screen}>
      <title>{t('app:pageTitle', { page: title })}</title>
      <header className={styles.school}>
        <Logo size="var(--logo-size)" />
        <div>
          <p className={styles.name}>{t('app:school')}</p>
          <p>{t('app:sundaySchool')}</p>
        </div>
      </header>
      <main className={styles.main}>{children}</main>
    </div>
  );
}
