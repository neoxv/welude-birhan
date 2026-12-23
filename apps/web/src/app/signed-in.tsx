import { useQuery } from '@tanstack/react-query';
import { useLayoutEffect } from 'react';
import { Navigate, useLocation } from 'react-router';
import { SessionContext, sessionQuery } from '../features/identity/session.ts';
import { i18next } from '../i18n.ts';
import { Failure } from '../ui/failure.tsx';
import { Shell } from './shell.tsx';

/** Shows the application to a signed-in user, and sends anyone else to sign in first. */
export function SignedIn() {
  const { data: session, error, refetch } = useQuery(sessionQuery);
  const location = useLocation();
  const language = session?.user.preferences.language;

  // Before the browser paints, so that nobody sees the page in the wrong language first.
  useLayoutEffect(() => {
    if (language) void i18next.changeLanguage(language);
  }, [language]);

  if (session) {
    return (
      <SessionContext value={session}>
        <Shell />
      </SessionContext>
    );
  }
  if (session === null) return <Navigate to="/login" replace state={{ from: location }} />;
  if (error) return <Failure error={error} onRetry={() => void refetch()} />;
  return null;
}
