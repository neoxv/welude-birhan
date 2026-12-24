import { useQuery } from '@tanstack/react-query';
import { useLayoutEffect } from 'react';
import { Navigate, useLocation } from 'react-router';
import { useIdleWatch } from '../features/identity/idle-watch.ts';
import {
  isSignedIn,
  SessionContext,
  sessionQuery,
  useSession,
} from '../features/identity/session.ts';
import { TwoStepGate } from '../features/identity/two-step-gate.tsx';
import { i18next } from '../i18n.ts';
import { Failure } from '../ui/failure.tsx';
import { Shell } from './shell.tsx';

/** Shows the application to a signed-in user, and sends anyone else to sign in first. */
export function SignedIn() {
  const { data: session, error, refetch } = useQuery(sessionQuery);
  const location = useLocation();
  const language = isSignedIn(session) ? session.user.preferences.language : undefined;

  // Before the browser paints, so that nobody sees the page in the wrong language first.
  useLayoutEffect(() => {
    if (language) void i18next.changeLanguage(language);
  }, [language]);

  if (isSignedIn(session)) {
    return (
      // For another user the pages start anew, with nothing that the last one had open or typed.
      <SessionContext key={session.user.id} value={session}>
        <Watched />
      </SessionContext>
    );
  }
  if (session !== undefined) {
    // Whoever signs in next comes back to this page, but not to what was typed: a search for a name
    // stands behind the # of the address.
    const from = { ...location, hash: '' };
    return <Navigate to="/login" replace state={{ from }} />;
  }
  if (error) return <Failure error={error} onRetry={() => void refetch()} />;
  return null;
}

function Watched() {
  useIdleWatch(useSession());
  return (
    <TwoStepGate>
      <Shell />
    </TwoStepGate>
  );
}
