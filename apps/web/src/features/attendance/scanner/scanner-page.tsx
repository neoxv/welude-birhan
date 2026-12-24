import { onlineManager, useQuery } from '@tanstack/react-query';
import type { SessionDetails } from '@wbssms/shared/attendance';
import { dateInAddisAbaba, timeInAddisAbaba } from '@wbssms/shared/calendar';
import { useState, useSyncExternalStore } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useParams } from 'react-router';
import { useDates } from '../../../dates.ts';
import { Button } from '../../../ui/button.tsx';
import { Failure } from '../../../ui/failure.tsx';
import { sessionPeopleQuery, sessionQuery, takesAttendance } from '../attendance.ts';
import { CheckInByName } from '../check-in-by-name.tsx';
import { Camera } from './camera.tsx';
import { Result } from './result.tsx';
import { useScans } from './scans.ts';
import styles from './scanner.module.css';
import { allowSound } from './sounds.ts';

/** The whole screen of a phone at the door: whose card is shown, and what came of it. */
export function ScannerPage() {
  const { t } = useTranslation();
  const { id = '' } = useParams();
  const { data: session, error, failureCount, fetchStatus, refetch } = useQuery(sessionQuery(id));
  // It asks every few seconds, so this follows the connection. The browser knows some losses at once.
  const isOnline = useSyncExternalStore(
    (onChange) => onlineManager.subscribe(onChange),
    () => onlineManager.isOnline(),
  );
  const isConnected = isOnline && failureCount === 0 && fetchStatus !== 'paused';
  const title = t('attendance:scanner.title', { program: session?.program.name ?? '' });

  return (
    <div className={styles.page}>
      <title>{t('app:pageTitle', { page: title })}</title>
      <header className={styles.bar}>
        <h1>{session?.program.name ?? t('attendance:scanner.open')}</h1>
        <p role="status" className={isConnected ? styles.connected : styles.disconnected}>
          {isConnected ? t('attendance:scanner.connected') : t('attendance:scanner.disconnected')}
        </p>
        <Link to={`/attendance/sessions/${id}`}>{t('attendance:scanner.toSession')}</Link>
      </header>
      {session ? (
        <Scanner session={session} isConnected={isConnected} />
      ) : error ? (
        <Failure error={error} onRetry={() => void refetch()} />
      ) : (
        <p>{t('app:loading')}</p>
      )}
    </div>
  );
}

type Mode = 'start' | 'camera' | 'name';

function Scanner({ session, isConnected }: { session: SessionDetails; isConnected: boolean }) {
  const { t } = useTranslation();
  const { showMoment } = useDates();
  const [mode, setMode] = useState<Mode>('start');
  const scans = useScans(session.id, isConnected);

  const goTo = (next: Mode) => {
    allowSound();
    scans.clear();
    setMode(next);
  };
  /** The time is enough on the day of the Session. A vigil goes on after midnight. */
  const showTime = (recordedAt: string) => {
    const moment = new Date(recordedAt);
    return dateInAddisAbaba(moment) === dateInAddisAbaba(new Date(session.startsAt))
      ? timeInAddisAbaba(moment)
      : showMoment(recordedAt);
  };

  const isTaking = takesAttendance(session);
  const hasResult = scans.isWaiting || scans.result || scans.error;
  const hasPast = mode !== 'name' && scans.past.length > 0;
  return (
    <>
      <dl className={styles.counts} aria-label={t('attendance:session.counts')}>
        <div>
          <dt>{t('attendance:statuses.present')}</dt>
          <dd>{session.present}</dd>
        </div>
        <div>
          <dt>{t('attendance:statuses.late')}</dt>
          <dd>{session.late}</dd>
        </div>
      </dl>
      {!isTaking && <p className={styles.main}>{t('attendance:scanner.notTaking')}</p>}
      {isTaking && mode === 'start' && (
        <p className={styles.main}>{t('attendance:scanner.startHint')}</p>
      )}
      {isTaking && mode === 'camera' && <Camera onSeen={scans.onSeen} />}
      {(mode === 'camera' || hasResult || hasPast) && <Result {...scans} showTime={showTime} />}
      {isTaking && mode === 'name' && <ByName sessionId={session.id} />}
      {isTaking && (
        <div className={styles.controls}>
          {mode !== 'camera' && (
            <Button look="main" onClick={() => goTo('camera')}>
              {t(mode === 'start' ? 'attendance:scanner.start' : 'attendance:scanner.toCamera')}
            </Button>
          )}
          {mode !== 'name' && (
            <Button onClick={() => goTo('name')}>{t('attendance:scanner.byName')}</Button>
          )}
        </div>
      )}
    </>
  );
}

function ByName({ sessionId }: { sessionId: string }) {
  const { data } = useQuery(sessionPeopleQuery(sessionId));
  return <CheckInByName sessionId={sessionId} people={data?.items ?? []} />;
}
