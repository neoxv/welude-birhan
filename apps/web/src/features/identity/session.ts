import { queryOptions } from '@tanstack/react-query';
import { Access } from '@wbssms/shared/access';
import { CurrentSession, TwoStepState } from '@wbssms/shared/identity';
import { createContext, use, useMemo } from 'react';
import { ApiFailure, request } from '../../api.ts';

export const sessionKey = ['session'];

/** Null when nobody is signed in, and `idle` when that is because the user did nothing for long. */
export type SessionState = CurrentSession | 'idle' | null;

export const isSignedIn = (state: SessionState | undefined): state is CurrentSession =>
  !!state && state !== 'idle';

export const sessionQuery = queryOptions({
  queryKey: sessionKey,
  queryFn: async (): Promise<SessionState> => {
    try {
      return await request(CurrentSession, 'GET', '/session');
    } catch (error) {
      if (error instanceof ApiFailure && error.status === 401) {
        return error.code === 'identity.session_idle' ? 'idle' : null;
      }
      throw error;
    }
  },
});

/** The signed-in user's own two-step sign-in. */
export const twoStepQuery = queryOptions({
  queryKey: ['two-step'],
  queryFn: () => request(TwoStepState, 'GET', '/two-step'),
});

export const SessionContext = createContext<CurrentSession | undefined>(undefined);

/** The signed-in user. Works on every page inside the shell. */
export function useSession(): CurrentSession {
  const session = use(SessionContext);
  if (!session) throw new Error('useSession works only on pages for signed-in users');
  return session;
}

/** What the signed-in user may do, for showing only what will work. The API enforces it. */
export function useAccess(): Access {
  const { grants } = useSession().user;
  return useMemo(() => new Access(grants), [grants]);
}
