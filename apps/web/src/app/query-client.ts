import { MutationCache, QueryCache, QueryClient } from '@tanstack/react-query';
import { ApiFailure } from '../api.ts';
import { sessionKey } from '../features/identity/session.ts';

/** When any request finds that the session has ended, the whole application goes to signing in. */
function onError(error: unknown): void {
  if (error instanceof ApiFailure && error.code === 'identity.not_signed_in') {
    queryClient.setQueryData(sessionKey, null);
  }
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
  },
});
