import { MutationCache, QueryCache, QueryClient } from '@tanstack/react-query';
import { ApiFailure } from '../api.ts';
import { isSignedIn, sessionKey, type SessionState } from '../features/identity/session.ts';

/** When any request finds that the session has ended, the whole application goes to signing in. */
function onError(error: unknown): void {
  if (!(error instanceof ApiFailure)) return;
  if (error.code === 'identity.not_signed_in') queryClient.setQueryData(sessionKey, null);
  if (error.code === 'identity.session_idle') queryClient.setQueryData(sessionKey, 'idle');
  // A role may have begun or ended since the menu was drawn.
  if (['app.no_access', 'identity.two_step_needed'].includes(error.code))
    void queryClient.invalidateQueries({ queryKey: sessionKey });
}

export const queryClient: QueryClient = new QueryClient({
  queryCache: new QueryCache({ onError }),
  mutationCache: new MutationCache({ onError }),
  defaultOptions: {
    queries: {
      // Asking again only helps when no answer came.
      retry: (attempts, error) =>
        attempts < 2 && error instanceof ApiFailure && error.code === 'app.unreachable',
    },
    // Without a connection a change fails at once. Otherwise it would wait, look as if it were under
    // way, and be made whenever the connection is back.
    mutations: { networkMode: 'always' },
  },
});

/**
 * Forgets everything that was read or sent for one user as soon as the session is not theirs any
 * more, whether it ended in any way or someone else has signed in, perhaps from another tab.
 */
let userId: string | undefined;
queryClient.getQueryCache().subscribe(({ type, query }) => {
  if (type !== 'updated' || query.queryKey[0] !== sessionKey[0]) return;
  const session = query.state.data as SessionState | undefined;
  const present = isSignedIn(session) ? session.user.id : undefined;
  if (present === userId) return;
  userId = present;
  queryClient.removeQueries({ predicate: (other) => other !== query });
  queryClient.getMutationCache().clear();
});
