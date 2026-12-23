import {
  applyDecorators,
  HttpCode,
  HttpStatus,
  SerializeOptions,
  SetMetadata,
} from '@nestjs/common';
import { ApiResponse } from '@nestjs/swagger';
import { ApiErrorBody } from '@wbssms/shared/errors';
import type { ZodType } from 'zod';
import { requireVisibleFields } from './field-groups.ts';

export const RESPONSE_SCHEMA = 'contract.response';

/**
 * What a route answers with. The schema is published in the OpenAPI description and also applied to
 * the response, so a field that is not in the schema never leaves the API. A schema that could hide a
 * restricted field stops the API from starting.
 */
export function Returns(schema: ZodType, status: HttpStatus = HttpStatus.OK): MethodDecorator {
  return applyDecorators(
    checkFieldGroups(schema),
    HttpCode(status),
    SerializeOptions({ schema }),
    SetMetadata(RESPONSE_SCHEMA, schema),
    ApiResponse({ status, description: 'Done', standardSchema: schema }),
    describeParameters,
  );
}

function checkFieldGroups(schema: ZodType): MethodDecorator {
  return (target, method) => {
    try {
      requireVisibleFields(schema);
    } catch (error) {
      throw new Error(`${target.constructor.name}.${String(method)}: ${(error as Error).message}`, {
        cause: error,
      });
    }
  };
}

/** For a route whose answer has no body. */
export function ReturnsNothing(): MethodDecorator {
  return applyDecorators(
    HttpCode(HttpStatus.NO_CONTENT),
    ApiResponse({ status: HttpStatus.NO_CONTENT, description: 'Done' }),
    describeParameters,
  );
}

/** Documents a refusal the route can make. */
export function Refuses(status: HttpStatus, description: string): MethodDecorator {
  return ApiResponse({ status, description, standardSchema: ApiErrorBody });
}

/**
 * Nest's OpenAPI support skips the parameters of methods without TypeScript's emitted type metadata,
 * which this repository does not emit. The parameters' schemas say everything the description needs.
 */
const describeParameters: MethodDecorator = (target, method) => {
  const handler = (target as Record<string | symbol, unknown>)[method] as { length: number };
  Reflect.defineMetadata('design:paramtypes', Array(handler.length).fill(Object), target, method);
};
