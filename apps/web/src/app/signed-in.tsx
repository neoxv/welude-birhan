import { useQuery } from '@tanstack/react-query';
import { Navigate, useLocation } from 'react-router';
import { SessionContext, sessionQuery } from '../features/identity/session.ts';
import { Failure } from '../ui/failure.tsx';
import { Shell } from './shell.tsx';

/** Shows the application to a signed-in user, and sends anyone else to sign in first. */
export function SignedIn() {
  const { data: session, error, refetch } = useQuery(sessionQuery);
  const location = useLocation();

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
