import {
  type CallHandler,
  type ExecutionContext,
  Inject,
  Injectable,
  type NestInterceptor,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { map, type Observable } from 'rxjs';
import type { ZodType } from 'zod';
import type { AuthenticatedRequest } from './access.ts';
import { RESPONSE_SCHEMA } from './contract.ts';
import { withoutRestricted } from './field-groups.ts';

/**
 * Leaves the fields marked with `inFieldGroup` out of every answer to a user without access to the
 * group. It runs on what the handler returns, before fields that the schema lacks are removed.
 */
@Injectable()
export class FieldGroupsInterceptor implements NestInterceptor {
  constructor(@Inject(Reflector) private readonly reflector: Reflector) {}

  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    const schema = this.reflector.get<ZodType | undefined>(RESPONSE_SCHEMA, context.getHandler());
    if (!schema) return next.handle();
    const { access } = context.switchToHttp().getRequest<AuthenticatedRequest>();
    return next.handle().pipe(map((answer) => withoutRestricted(answer, schema, access)));
  }
}
