import { useEffect, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { Button } from '../../ui/button.tsx';
import styles from './two-step.module.css';

/** Shows new recovery codes, which cannot be shown again, until the user says that they are safe. */
export function RecoveryCodes({ codes, onKept }: { codes: string[]; onKept: () => void }) {
  const { t } = useTranslation();
  const heading = useRef<HTMLHeadingElement>(null);
  // They take the place of the form that made them, so that is where the reader goes on.
  useEffect(() => heading.current?.focus(), []);
  return (
    <div className={styles.part}>
      <h2 ref={heading} tabIndex={-1}>
        {t('identity:recoveryCodes.title')}
      </h2>
      <p>{t('identity:recoveryCodes.explanation')}</p>
      <ul className={styles.codes} aria-label={t('identity:recoveryCodes.title')}>
        {codes.map((code) => (
          <li key={code}>{code}</li>
        ))}
      </ul>
      <Button look="main" onClick={onKept}>
        {t('identity:recoveryCodes.kept')}
      </Button>
    </div>
  );
}
