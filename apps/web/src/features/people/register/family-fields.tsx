import { useTranslation } from 'react-i18next';
import { ConsentFields } from '../../family/consent-fields.tsx';
import { RelativeFields } from '../../family/relative-fields.tsx';
import type { PartProps } from './draft.ts';
import styles from './register.module.css';

/** The guardian whom someone under 18 needs, and their consent, which can wait. */
export function FamilyFields({ isWrong }: PartProps) {
  const { t } = useTranslation();
  return (
    <section className={styles.part} aria-labelledby="guardian">
      <h2 id="guardian">{t('family:guardian.title')}</h2>
      <p>{t('family:guardian.explanation')}</p>
      <RelativeFields prefix="family.guardian." isWrong={isWrong} asGuardian />
      <h3>{t('family:guardian.consent')}</h3>
      <p>{t('family:guardian.consentHint')}</p>
      <ConsentFields prefix="family.consent." isWrong={isWrong} canWait />
    </section>
  );
}
