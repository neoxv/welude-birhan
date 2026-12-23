import { queryOptions } from '@tanstack/react-query';
import { CurrentSession } from '@wbssms/shared/identity';
import { createContext, use } from 'react';
import { ApiFailure, request } from '../../api.ts';

export const sessionKey = ['session'];

/** The current session, or null when nobody is signed in. */
export const sessionQuery = queryOptions({
  queryKey: sessionKey,
  queryFn: async (): Promise<CurrentSession | null> => {
    try {
      return await request(CurrentSession, 'GET', '/session');
    } catch (error) {
      if (error instanceof ApiFailure && error.status === 401) return null;
      throw error;
    }
  },
});

export const SessionContext = createContext<CurrentSession | undefined>(undefined);

/** The signed-in user. Works on every page inside the shell. */
export function useSession(): CurrentSession {
  const session = use(SessionContext);
  if (!session) throw new Error('useSession works only on pages for signed-in users');
  return session;
}
