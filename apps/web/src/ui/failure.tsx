import { useTranslation } from 'react-i18next';
import { ApiFailure } from '../api.ts';
import { Button } from './button.tsx';
import styles from './failure.module.css';

interface Props {
  error: unknown;
  /** Offers a button that tries again. */
  onRetry?: () => void;
}

/** Tells the user what went wrong with a request, in their language. */
export function Failure({ error, onRetry }: Props) {
  const { t } = useTranslation();
  const [area, reason] = (error instanceof ApiFailure ? error.code : 'app.unexpected').split('.');
  return (
    <div role="alert" className={styles.failure}>
      <p>{t([`${area}:errors.${reason}`, 'app:errors.unexpected'])}</p>
      {onRetry && <Button onClick={onRetry}>{t('app:tryAgain')}</Button>}
    </div>
  );
}
