import {
  type CallHandler,
  type ExecutionContext,
  Inject,
  Injectable,
  type NestInterceptor,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { type Access, fieldGroupOf } from '@wbssms/shared/access';
import { map, type Observable } from 'rxjs';
import { z, type ZodType } from 'zod';
import type { AuthenticatedRequest } from './access.ts';
import { RESPONSE_SCHEMA } from './contract.ts';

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

function withoutRestricted(value: unknown, schema: unknown, access: Access | undefined): unknown {
  if (value === null || value === undefined) return value;
  if (schema instanceof z.ZodOptional || schema instanceof z.ZodNullable) {
    return withoutRestricted(value, schema.unwrap(), access);
  }
  if (schema instanceof z.ZodArray && Array.isArray(value)) {
    return value.map((item) => withoutRestricted(item, schema.element, access));
  }
  if (schema instanceof z.ZodUnion) {
    return schema.options.reduce(
      (kept: unknown, option) => withoutRestricted(kept, option, access),
      value,
    );
  }
  if (schema instanceof z.ZodRecord && typeof value === 'object') {
    return Object.fromEntries(
      Object.entries(value).map(([key, item]) => [
        key,
        withoutRestricted(item, schema.valueType, access),
      ]),
    );
  }
  if (schema instanceof z.ZodObject && typeof value === 'object') {
    const kept: Record<string, unknown> = { ...value };
    for (const [name, field] of Object.entries(schema.shape)) {
      if (isRestricted(name, field as ZodType, kept, access)) delete kept[name];
      else if (name in kept) kept[name] = withoutRestricted(kept[name], field, access);
    }
    return kept;
  }
  return value;
}

function isRestricted(
  name: string,
  field: ZodType,
  holder: Record<string, unknown>,
  access: Access | undefined,
): boolean {
  const group = groupWithin(field);
  if (!group || holder[name] === undefined) return false;
  const { sectionId } = holder;
  if (sectionId !== null && typeof sectionId !== 'string') {
    throw new Error(
      `Return \`sectionId\` (or null) beside ${name}: it decides who may see its field group`,
    );
  }
  return !access?.may(`${group}.view`, { sectionId });
}

/** The mark may be under further `.optional()` or `.nullable()`, which make a new schema. */
function groupWithin(field: ZodType): ReturnType<typeof fieldGroupOf> {
  const isWrapped = field instanceof z.ZodOptional || field instanceof z.ZodNullable;
  return fieldGroupOf(field) ?? (isWrapped ? groupWithin(field.unwrap() as ZodType) : undefined);
}
