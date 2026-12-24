import {
  applyDecorators,
  createParamDecorator,
  type ExecutionContext,
  HttpStatus,
  SetMetadata,
} from '@nestjs/common';
import { ApiResponse } from '@nestjs/swagger';
import type { Access, Permission } from '@wbssms/shared/access';
import { ApiErrorBody } from '@wbssms/shared/errors';
import type { CurrentSession } from '@wbssms/shared/identity';
import type { Request } from 'express';
import { ApiError } from './api-error.ts';

/** Who may use a route. The identity module's guard enforces it. */
export type RouteAccess =
  | { to: 'everyone' }
  | { to: 'signed-in'; beforeTwoStep: boolean }
  | { to: 'permitted'; anyOf: Permission[]; inSection: boolean };

export const ROUTE_ACCESS = 'access.route';
const stateAccess = (access: RouteAccess) => SetMetadata(ROUTE_ACCESS, access);

/** Opens a route to people who have not signed in. */
export const Public = () => stateAccess({ to: 'everyone' });

/**
 * For a route that serves any signed-in user, whatever their roles, such as their own settings.
 * `beforeTwoStep` opens it also to a System Administrator who has yet to set up two-step sign-in,
 * which only the routes on the way there need.
 */
export const AnyUser = ({ beforeTwoStep = false } = {}) =>
  stateAccess({ to: 'signed-in', beforeTwoStep });

/** Admits users who have one of these permissions for the whole school. */
export const Allow = (...anyOf: Permission[]) =>
  applyDecorators(stateAccess({ to: 'permitted', anyOf, inSection: false }), describeRefusal);

/**
 * Also admits users who have the permission in some Sections only. The handler must then keep to
 * those: limit lists to `access.sections(...)`, and call `requireAccess` for a single record.
 */
export const AllowInSection = (...anyOf: Permission[]) =>
  applyDecorators(stateAccess({ to: 'permitted', anyOf, inSection: true }), describeRefusal);

const describeRefusal = ApiResponse({
  status: HttpStatus.FORBIDDEN,
  description: 'The user has no access to this. The attempt is logged',
  standardSchema: ApiErrorBody,
});

export type AuthenticatedRequest = Request & { session?: CurrentSession; access?: Access };
export type User = CurrentSession['user'];

export const Session = createParamDecorator((_: unknown, context: ExecutionContext) =>
  signedIn(context, 'session'),
);

/** The signed-in user, as a controller parameter: `@CurrentUser() user: User`. */
export const CurrentUser = createParamDecorator(
  (_: unknown, context: ExecutionContext) => signedIn(context, 'session').user,
);

/** What the signed-in user may do, as a controller parameter: `@CurrentAccess() access: Access`. */
export const CurrentAccess = createParamDecorator((_: unknown, context: ExecutionContext) =>
  signedIn(context, 'access'),
);

function signedIn<K extends 'session' | 'access'>(context: ExecutionContext, what: K) {
  const value = context.switchToHttp().getRequest<AuthenticatedRequest>()[what];
  if (!value) throw new Error('A public route has no signed-in user');
  return value;
}

/** A refusal because of who the user is. Wherever it is thrown, the attempt is logged. */
export class NoAccess extends ApiError {
  readonly needed: readonly Permission[];
  /** The Person whose details were asked for. */
  readonly personId: string | undefined;

  constructor(
    needed: readonly Permission[],
    personId?: string,
    code: `${string}.${string}` = 'app.no_access',
  ) {
    super(HttpStatus.FORBIDDEN, code, `This needs ${needed.join(' or ')}`);
    this.needed = needed;
    this.personId = personId;
  }
}

/** A refusal because the record is the user's own. Somebody else with the permission may do it. */
export class OwnRecord extends NoAccess {
  constructor(needed: Permission, personId: string) {
    super([needed], personId, 'app.own_record');
  }
}

/** Refuses unless the user has the permission in the Section that the record belongs to. */
export function requireAccess(
  access: Access,
  permission: Permission,
  record: { sectionId: string | null; personId?: string },
): void {
  if (!access.may(permission, record)) throw new NoAccess([permission], record.personId);
}
