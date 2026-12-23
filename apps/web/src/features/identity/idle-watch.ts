import { useQueryClient } from '@tanstack/react-query';
import type { CurrentSession } from '@wbssms/shared/identity';
import { useEffect } from 'react';
import { idleSeconds, isReportDue } from '../../activity.ts';
import { sessionQuery } from './session.ts';

const CHECK_EVERY = 10_000;

/**
 * Takes the page off the screen when the user has done nothing for too long. The server decides
 * whether the session has ended, because the user may be busy in another tab. While the user works
 * on something that sends no requests, such as a long form, this lets the server know.
 */
export function useIdleWatch({ idleMinutes }: CurrentSession): void {
  const queryClient = useQueryClient();
  useEffect(() => {
    const check = async () => {
      const isIdle = idleSeconds() >= idleMinutes * 60;
      if (!isIdle && !isReportDue()) return;
      try {
        await queryClient.fetchQuery({ ...sessionQuery, staleTime: 0, retry: false });
      } catch {
        // Without an answer, it is safer to hide what is on the screen.
        if (isIdle) queryClient.setQueryData(sessionQuery.queryKey, 'idle');
      }
    };
    const onCheck = () => void check();
    const timer = setInterval(onCheck, CHECK_EVERY);
    // Browsers slow timers down in tabs that nobody sees, and stop them while the computer sleeps.
    document.addEventListener('visibilitychange', onCheck);
    return () => {
      clearInterval(timer);
      document.removeEventListener('visibilitychange', onCheck);
    };
  }, [idleMinutes, queryClient]);
}
