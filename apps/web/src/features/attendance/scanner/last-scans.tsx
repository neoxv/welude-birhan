import type { ScanResult } from '@wbssms/shared/attendance';
import { timeInAddisAbaba } from '@wbssms/shared/calendar';
import { fullName } from '@wbssms/shared/people';
import { useTranslation } from 'react-i18next';
import { isRefused } from './refused.ts';
import type { PastScan } from './scans.ts';
import styles from './scanner.module.css';

/** The last scans, the newest first, for an operator who looked away when one was answered. */
export function LastScans({ scans }: { scans: PastScan[] }) {
  const { t } = useTranslation();
  if (scans.length === 0) return null;
  const outcomeOf = (result: ScanResult) => {
    if (result.outcome === 'checked_in') {
      return result.isRepeat
        ? t('attendance:scanner.last.repeat')
        : t(`attendance:statuses.${result.record.status}`);
    }
    return result.record
      ? t('attendance:scanner.last.repeat')
      : t('attendance:scanner.last.refused', {
          reason: t(`attendance:scanner.last.reasons.${result.reason}`),
        });
  };
  return (
    <section className={styles.last} aria-label={t('attendance:scanner.last.title')}>
      <h2>{t('attendance:scanner.last.title')}</h2>
      <ol>
        {scans.map(({ number, at, result, error }) => (
          <li key={number}>
            <span>{timeInAddisAbaba(new Date(at))}</span>
            {result?.person && <strong>{fullName(result.person)}</strong>}
            <span>
              {result
                ? outcomeOf(result)
                : error && isRefused(error)
                  ? t('attendance:scanner.refused')
                  : t('attendance:scanner.unconfirmed')}
            </span>
          </li>
        ))}
      </ol>
    </section>
  );
}
