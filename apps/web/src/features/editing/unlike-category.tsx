import { useEffect, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { Button } from '../../ui/button.tsx';
import { Warning } from '../../ui/warning.tsx';
import styles from './editing.module.css';

interface Props {
  /** Another object each time that it is asked, even about the same date, to lead people to it. */
  asked: object;
  busy: boolean;
  onConfirm: () => void;
}

/** Asks whether a birth date is right that does not fit the Category. */
export function UnlikeCategory({ asked, busy, onConfirm }: Props) {
  const { t } = useTranslation();
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    heading.current?.focus();
    // The focus brings only the heading into view, and not what there is to read and to press.
    heading.current?.parentElement?.scrollIntoView({ block: 'nearest' });
  }, [asked]);
  return (
    <Warning>
      <h3 ref={heading} tabIndex={-1}>
        {t('editing:unlikeCategory.title')}
      </h3>
      <p>{t('editing:unlikeCategory.explanation')}</p>
      <div className={styles.actions}>
        <Button busy={busy} onClick={onConfirm}>
          {t('editing:unlikeCategory.confirm')}
        </Button>
      </div>
    </Warning>
  );
}
