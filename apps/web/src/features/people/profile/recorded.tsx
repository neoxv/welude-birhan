import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import styles from '../people.module.css';

/** A detail of a person, or a remark that nobody has recorded it. */
export function Recorded({ children }: { children: ReactNode }) {
  const { t } = useTranslation();
  const isMissing =
    children === null || children === undefined || children === false || children === '';
  return isMissing ? (
    <span className={styles.missing}>{t('people:profile.notRecorded')}</span>
  ) : (
    children
  );
}
