import type { MissingDetail } from '@wbssms/shared/people';
import { useTranslation } from 'react-i18next';
import styles from './family.module.css';

/** Says that a profile is incomplete, and what is missing. Shows nothing once it is complete. */
export function Missing({ details }: { details: readonly MissingDetail[] | undefined }) {
  const { t, i18n } = useTranslation();
  if (!details || details.length === 0) return null;
  const list = new Intl.ListFormat(i18n.language).format(
    details.map((detail) => t(`family:missing.${detail}`)),
  );
  return (
    <p className={styles.missing}>
      <IncompleteMark /> {t('family:stillMissing', { details: list })}
    </p>
  );
}

export function IncompleteMark() {
  const { t } = useTranslation();
  return <strong className={styles.incomplete}>{t('family:incomplete')}</strong>;
}
