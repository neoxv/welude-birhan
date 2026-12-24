import type { Attendee, ScanResult } from '@wbssms/shared/attendance';
import { fullName } from '@wbssms/shared/people';
import { useTranslation } from 'react-i18next';
import { ApiFailure } from '../../../api.ts';
import { useAbout } from '../attendance.ts';
import { LastScans } from './last-scans.tsx';
import { isRefused } from './refused.ts';
import type { PastScan, Sight } from './scans.ts';
import styles from './scanner.module.css';

interface Props {
  /** Another one for each scan. */
  number: number;
  isWaiting: boolean;
  result: ScanResult | undefined;
  error: Error | null;
  sight: Sight;
  past: PastScan[];
  showTime: (recordedAt: string) => string;
}

/**
 * What came of the last scan, to be understood at a glance. Each kind has a colour, a sign, a frame
 * and words of its own, so that no two differ only by red and green.
 */
export function Result({ number, isWaiting, result, error, sight, past, showTime }: Props) {
  const { t } = useTranslation();
  const isShown = !isWaiting && (result ?? error);
  // Only what the operator can do something about is said beside a result.
  const isUrgent = sight === 'several' || sight === 'unread';
  const hint = !isWaiting && sight && (isUrgent || !isShown) && hints[sight];
  return (
    <div className={styles.results}>
      {/* It stays on the page and is emptied for each scan, so that two equal results are both read out. */}
      <div aria-live="assertive" aria-atomic="true">
        {isShown && (
          <div key={number}>
            {error ? <Failed error={error} /> : <Came result={result!} showTime={showTime} />}
          </div>
        )}
      </div>
      {isWaiting && <p className={styles.waiting}>{t('attendance:scanner.checking')}</p>}
      {hint && (
        <p role="status" className={styles.hint}>
          {t(`attendance:scanner.${hint}`)}
        </p>
      )}
      {/* In the place of a result, so that the picture of the camera keeps its size. */}
      {!isWaiting && !isShown && !isUrgent && <LastScans scans={past} />}
    </div>
  );
}

const hints = { clear: 'ready', several: 'several', unread: 'unread', quiet: 'quiet' } as const;

function Came({ result, showTime }: { result: ScanResult; showTime: Props['showTime'] }) {
  const { t } = useTranslation();
  if (result.outcome === 'refused' && result.record) {
    return (
      <div className={styles.repeat}>
        <Sign of="repeat" />
        <strong>
          {t('attendance:scanner.repeat', { time: showTime(result.record.recordedAt) })}
        </strong>
        {result.person && <Person person={result.person} />}
        <p className={styles.notice}>
          {result.reason === 'card_cancelled'
            ? t('attendance:scanner.oldCard')
            : t(`attendance:scanner.refusals.${result.reason}`)}
        </p>
      </div>
    );
  }
  if (result.outcome === 'refused') {
    return (
      <div className={styles.refused}>
        <Sign of="refused" />
        <strong>{t('attendance:scanner.refused')}</strong>
        {result.person && <Person person={result.person} />}
        <p>{t(`attendance:scanner.refusals.${result.reason}`)}</p>
      </div>
    );
  }
  const { person, record, isRepeat, isSuspended } = result;
  const time = showTime(record.recordedAt);
  return (
    <div className={isRepeat ? styles.repeat : styles.checkedIn}>
      <Sign of={isRepeat ? 'repeat' : 'checkedIn'} />
      <strong>
        {isRepeat
          ? t('attendance:scanner.repeat', { time })
          : t('attendance:scanner.checkedIn', {
              status: t(`attendance:statuses.${record.status}`),
              time,
            })}
      </strong>
      <Person person={person} />
      {isRepeat && <p>{t('attendance:scanner.notCounted')}</p>}
      {isSuspended && <p className={styles.notice}>{t('attendance:checkIn.suspended')}</p>}
    </div>
  );
}

/** The person was refused by a rule, or nobody knows: then it says that nothing is confirmed. */
function Failed({ error }: { error: Error }) {
  const { t } = useTranslation();
  const code = error instanceof ApiFailure ? error.code : 'app.unexpected';
  const [area, reason] = code.split('.');
  const isRefusal = isRefused(error);
  return (
    <div className={styles.refused}>
      <Sign of="refused" />
      <strong>
        {isRefusal ? t('attendance:scanner.refused') : t('attendance:scanner.unconfirmed')}
      </strong>
      <p>
        {code === 'app.no_access'
          ? t('attendance:scanner.refusals.no_access')
          : t([`${area}:errors.${reason}`, 'app:errors.unexpected'])}
      </p>
      {!isRefusal && <p>{t('attendance:scanner.showAgain')}</p>}
    </div>
  );
}

function Person({ person }: { person: Attendee }) {
  const about = useAbout();
  return (
    <p className={styles.person}>
      <span>{fullName(person)}</span>
      <small>{about(person)}</small>
    </p>
  );
}

const signs = {
  checkedIn: 'M5 13l5 5L20 7',
  repeat: 'M12 6v7l4 3',
  refused: 'M6 6l12 12M18 6L6 18',
};

/** A tick, a clock or a cross. The words beside it say the same. */
const Sign = ({ of }: { of: keyof typeof signs }) => (
  <svg viewBox="0 0 24 24" aria-hidden="true" className={styles.sign}>
    {of === 'repeat' && <circle cx="12" cy="12" r="10" />}
    <path d={signs[of]} />
  </svg>
);
