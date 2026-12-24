import {
  type CanActivate,
  type ExecutionContext,
  HttpStatus,
  Inject,
  Injectable,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { Access } from '@wbssms/shared/access';
import { IDLE_SECONDS_HEADER } from '@wbssms/shared/identity';
import {
  type AuthenticatedRequest,
  NoAccess,
  ROUTE_ACCESS,
  type RouteAccess,
} from '../../platform/access.ts';
import { ApiError } from '../../platform/api-error.ts';
import { Clock } from '../../platform/clock.ts';
import { CurrentActor } from '../../platform/current-actor.ts';
import { CurrentRequest } from '../../platform/current-request.ts';
import { sessionTokenOf } from './session-cookie.ts';
import { Sessions } from './sessions.ts';

type RestrictedRoute = Exclude<RouteAccess, { to: 'everyone' }>;

/** Runs before every route of every module, and lets in only whom the route says it is for. */
@Injectable()
export class AccessGuard implements CanActivate {
  constructor(
    @Inject(Reflector) private readonly reflector: Reflector,
    @Inject(Sessions) private readonly sessions: Sessions,
    @Inject(CurrentActor) private readonly actor: CurrentActor,
    @Inject(CurrentRequest) private readonly current: CurrentRequest,
    @Inject(Clock) private readonly clock: Clock,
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
    const idleSeconds = idleSecondsOf(request);
    const { session, access } = await this.#admit(token, route, idleSeconds);
    request.session = session;
    request.access = access;

    const arrivedAt = this.clock.now().getTime();
    this.current.admittedBy(async () => {
      // Waiting for an answer is not something that the user does.
      const waited = Math.floor((this.clock.now().getTime() - arrivedAt) / 1000);
      return (await this.#admit(token, route, idleSeconds + waited)).access;
    });
    return true;
  }

  /** Who the user is and what they may do, unless they may not use the route now. */
  async #admit(token: string | undefined, route: RestrictedRoute, idleSeconds: number) {
    const session = token ? await this.sessions.find(token, { idleSeconds }) : undefined;
    if (session === 'idle') {
      throw new ApiError(
        HttpStatus.UNAUTHORIZED,
        'identity.session_idle',
        'The session ended because the user did nothing for too long',
      );
    }
    if (!session) {
      throw new ApiError(HttpStatus.UNAUTHORIZED, 'identity.not_signed_in', 'Nobody is signed in');
    }
    // Before the refusals below, which the audit log has with the name of the user.
    this.actor.set(session.user);
    if (session.mustSetUpTwoStep && !(route.to === 'signed-in' && route.beforeTwoStep)) {
      throw new ApiError(
        HttpStatus.FORBIDDEN,
        'identity.two_step_needed',
        'A System Administrator must set up two-step sign-in first',
      );
    }
    const access = new Access(session.user.grants);
    if (route.to === 'permitted') {
      const isAllowed = route.anyOf.some((permission) =>
        route.inSection ? access.mayAnywhere(permission) : access.may(permission),
      );
      if (!isAllowed) throw new NoAccess(route.anyOf);
    }
    return { session, access };
  }
}

/** Anything but a number of seconds counts as none, as if the user had just done something. */
function idleSecondsOf(request: AuthenticatedRequest): number {
  const sent = request.get(IDLE_SECONDS_HEADER) ?? '';
  return /^\d{1,9}$/.test(sent) ? Number(sent) : 0;
}
