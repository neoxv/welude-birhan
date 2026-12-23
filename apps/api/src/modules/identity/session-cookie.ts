import type { CookieOptions, Request } from 'express';

/** The `__Host-` prefix makes browsers refuse the cookie unless it is secure and for this host only. */
export const SESSION_COOKIE = '__Host-session';

export const sessionCookieOptions: CookieOptions = {
  httpOnly: true,
  secure: true,
  sameSite: 'strict',
  path: '/',
};

export function sessionTokenOf(request: Request): string | undefined {
  const token: unknown = request.cookies[SESSION_COOKIE];
  return typeof token === 'string' ? token : undefined;
}
