import {
  type CanActivate,
  type ExecutionContext,
  HttpStatus,
  Inject,
  Injectable,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { Access } from '@wbssms/shared/access';
import {
  type AuthenticatedRequest,
  NoAccess,
  ROUTE_ACCESS,
  type RouteAccess,
} from '../../platform/access.ts';
import { ApiError } from '../../platform/api-error.ts';
import { CurrentActor } from '../../platform/current-actor.ts';
import { sessionTokenOf } from './session-cookie.ts';
import { Sessions } from './sessions.ts';

/** Runs before every route of every module, and lets in only whom the route says it is for. */
@Injectable()
export class AccessGuard implements CanActivate {
  constructor(
    @Inject(Reflector) private readonly reflector: Reflector,
    @Inject(Sessions) private readonly sessions: Sessions,
    @Inject(CurrentActor) private readonly actor: CurrentActor,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const route = this.reflector.getAllAndOverride<RouteAccess | undefined>(ROUTE_ACCESS, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (!route) {
      const name = `${context.getClass().name}.${context.getHandler().name}`;
      throw new Error(
        `${name} must say who may use it, with @Allow() or another of platform/access`,
      );
    }
    if (route.to === 'everyone') return true;

    const request = context.switchToHttp().getRequest<AuthenticatedRequest>();
    const token = sessionTokenOf(request);
    const session = token ? await this.sessions.find(token) : undefined;
    if (!session) {
      throw new ApiError(HttpStatus.UNAUTHORIZED, 'identity.not_signed_in', 'Nobody is signed in');
    }
    const access = new Access(session.user.grants);
    request.session = session;
    request.access = access;
    this.actor.set(session.user);

    if (route.to === 'permitted') {
      const isAllowed = route.anyOf.some((permission) =>
        route.inSection ? access.mayAnywhere(permission) : access.may(permission),
      );
      if (!isAllowed) throw new NoAccess(route.anyOf);
    }
    return true;
  }
}
