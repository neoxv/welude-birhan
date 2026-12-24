import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';
import { useDates } from '../../dates.ts';
import { Failure } from '../../ui/failure.tsx';
import { leftOpenQuery } from './attendance.ts';
import styles from './attendance.module.css';

/** The Sessions of any week that someone forgot to close, until somebody does. */
export function LeftOpen() {
  const { t } = useTranslation();
  const { showMoment } = useDates();
  const { data, error, refetch } = useQuery(leftOpenQuery);
  if (error) return <Failure error={error} onRetry={() => void refetch()} />;
  if (!data || data.items.length === 0) return null;

  return (
    <section className={styles.part} aria-label={t('attendance:leftOpen.title')}>
      <h2>{t('attendance:leftOpen.title')}</h2>
      <p>{t('attendance:leftOpen.explanation')}</p>
      <ul className={styles.leftOpen}>
        {data.items.map(({ id, program, startsAt }) => (
          <li key={id}>
            <Link to={`/attendance/sessions/${id}`}>
              {t('attendance:leftOpen.session', {
                program: program.name,
                time: showMoment(startsAt),
              })}
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}
