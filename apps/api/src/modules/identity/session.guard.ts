import {
  type CanActivate,
  type ExecutionContext,
  HttpStatus,
  Inject,
  Injectable,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { ApiError } from '../../platform/api-error.ts';
import { type AuthenticatedRequest, PUBLIC } from './access.ts';
import { sessionTokenOf } from './session-cookie.ts';
import { Sessions } from './sessions.ts';

/** Runs before every route of every module. Only routes marked `@Public()` work without a session. */
@Injectable()
export class SessionGuard implements CanActivate {
  constructor(
    @Inject(Reflector) private readonly reflector: Reflector,
    @Inject(Sessions) private readonly sessions: Sessions,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    if (this.reflector.getAllAndOverride(PUBLIC, [context.getHandler(), context.getClass()])) {
      return true;
    }
    const request = context.switchToHttp().getRequest<AuthenticatedRequest>();
    const token = sessionTokenOf(request);
    const session = token ? await this.sessions.find(token) : undefined;
    if (!session) {
      throw new ApiError(HttpStatus.UNAUTHORIZED, 'identity.not_signed_in', 'Nobody is signed in');
    }
    request.session = session;
    return true;
  }
}
