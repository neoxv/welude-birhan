import { useEffect, useEffectEvent, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Button } from '../../../ui/button.tsx';
import { loadDecoder, type Look, NOTHING, readCodes } from './decoder.ts';
import styles from './scanner.module.css';

/** Why there is no picture. Each has a text at `attendance:scanner.camera`. */
type Problem = 'insecure' | 'refused' | 'missing' | 'busy' | 'failed' | 'decoder';

const problems: Record<string, Problem> = {
  NotAllowedError: 'refused',
  SecurityError: 'refused',
  NotFoundError: 'missing',
  OverconstrainedError: 'missing',
  NotReadableError: 'busy',
  AbortError: 'busy',
};

/** The light of a phone, which TypeScript does not know of. */
type WithTorch<T> = T & { torch?: boolean };

const LOOK_EVERY_MS = 120;

/**
 * The picture of the camera on the back. While it is on the page, it says several times a second
 * what it sees, also when that is nothing.
 */
export function Camera({ onSeen }: { onSeen: (look: Look) => void }) {
  const { t } = useTranslation();
  const [attempt, setAttempt] = useState(0);
  const [state, setState] = useState<Problem | 'starting' | 'running'>('starting');
  const [track, setTrack] = useState<MediaStreamTrack>();
  const video = useRef<HTMLVideoElement>(null);
  const seen = useEffectEvent(onSeen);

  useEffect(() => {
    let stream: MediaStream | undefined;
    const page = new AbortController();
    const isOver = () => page.signal.aborted;
    const element = video.current!;

    const run = async () => {
      // Browsers leave it out on pages that did not come over HTTPS.
      const devices = navigator.mediaDevices as MediaDevices | undefined;
      if (!devices) return setState('insecure');
      try {
        stream = await devices.getUserMedia({
          video: { facingMode: 'environment', width: { ideal: 1280 }, height: { ideal: 720 } },
        });
        if (isOver()) return stop();
        const [camera] = stream.getVideoTracks();
        // Another application has taken it, or the user has taken the permission back.
        camera!.addEventListener('ended', () => setState('busy'));
        element.srcObject = stream;
        await element.play();
        setTrack(camera);
      } catch (error) {
        if (!isOver()) setState(problems[(error as Error).name] ?? 'failed');
        return;
      }
      try {
        await loadDecoder();
        if (!isOver()) setState('running');
        while (!isOver()) {
          const started = performance.now();
          const look = document.hidden ? NOTHING : await readCodes(element);
          if (!isOver()) seen(look);
          // A slow phone gets as much time for everything else as this takes.
          const took = performance.now() - started;
          await new Promise((resolve) => setTimeout(resolve, Math.max(took, LOOK_EVERY_MS - took)));
        }
      } catch {
        if (!isOver()) setState('decoder');
      }
    };
    const stop = () => stream?.getTracks().forEach((one) => one.stop());
    // Some phones pause the picture while the screen is off.
    const onVisible = () => {
      if (!document.hidden && element.srcObject) void element.play().catch(() => {});
    };

    void run();
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      page.abort();
      document.removeEventListener('visibilitychange', onVisible);
      stop();
    };
  }, [attempt]);
  useScreenOn();

  const again = () => {
    // A browser may remember that a file could not be had, until the page is loaded again.
    if (state === 'decoder') return window.location.reload();
    setState('starting');
    setTrack(undefined);
    setAttempt(attempt + 1);
  };
  const isWorking = state === 'starting' || state === 'running';

  return (
    <div className={styles.camera}>
      <video ref={video} muted playsInline aria-hidden="true" hidden={!isWorking} />
      {state === 'starting' && <p role="status">{t('attendance:scanner.camera.starting')}</p>}
      {!isWorking && (
        <div role="alert" className={styles.problem}>
          <p>{t(`attendance:scanner.camera.${state}`)}</p>
          <Button onClick={again}>{t('app:tryAgain')}</Button>
        </div>
      )}
      {state === 'running' && track && <Torch key={track.id} track={track} />}
    </div>
  );
}

/** Turns the light of the phone on, if it has one that a page may use. */
function Torch({ track }: { track: MediaStreamTrack }) {
  const { t } = useTranslation();
  const [isOn, setIsOn] = useState(false);
  // Firefox does not have this function.
  const capabilities = (track as Partial<MediaStreamTrack>).getCapabilities?.call(track);
  if (!(capabilities as WithTorch<MediaTrackCapabilities> | undefined)?.torch) return null;

  const change = async () => {
    const light: WithTorch<MediaTrackConstraintSet> = { torch: !isOn };
    try {
      await track.applyConstraints({ advanced: [light] });
      setIsOn(!isOn);
    } catch {
      // The phone keeps the light as it was, which the user sees.
    }
  };
  return (
    <div className={styles.torch}>
      <Button aria-pressed={isOn} onClick={() => void change()}>
        {t('attendance:scanner.light')}
      </Button>
    </div>
  );
}

/** Keeps the phone from switching its screen off while the operator waits for people. */
function useScreenOn(): void {
  useEffect(() => {
    let isOver = false;
    let lock: WakeLockSentinel | undefined;
    const ask = async () => {
      if (document.hidden) return;
      try {
        // Not in every browser, and refused when the battery is low.
        lock = await (navigator as Partial<Navigator>).wakeLock?.request('screen');
        if (isOver) await lock?.release();
      } catch {
        // Then the screen goes off after a while, as usual.
      }
    };
    void ask();
    // The browser gives it back whenever the page is hidden.
    const onVisible = () => void ask();
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      isOver = true;
      document.removeEventListener('visibilitychange', onVisible);
      void lock?.release();
    };
  }, []);
}
