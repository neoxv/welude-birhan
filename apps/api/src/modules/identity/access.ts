import { createParamDecorator, type ExecutionContext, SetMetadata } from '@nestjs/common';
import type { CurrentSession } from '@wbssms/shared/identity';
import type { Request } from 'express';

export const PUBLIC = 'identity.public';

/** Opens a route to people who have not signed in. Every other route requires a session. */
export const Public = () => SetMetadata(PUBLIC, true);

export type AuthenticatedRequest = Request & { session?: CurrentSession };

/** The signed-in user, as a controller parameter: `@CurrentUser() user: User`. */
export const CurrentUser = createParamDecorator(
  (_: unknown, context: ExecutionContext) => sessionOf(context).user,
);
export type User = CurrentSession['user'];

export const Session = createParamDecorator((_: unknown, context: ExecutionContext) =>
  sessionOf(context),
);

function sessionOf(context: ExecutionContext): CurrentSession {
  const { session } = context.switchToHttp().getRequest<AuthenticatedRequest>();
  if (!session) throw new Error('A public route has no signed-in user');
  return session;
}
