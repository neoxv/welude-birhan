import { HttpException, type HttpStatus } from '@nestjs/common';
import type { ApiErrorBody } from '@wbssms/shared/errors';

/** A refusal with a code the web application can translate. See ApiErrorBody. */
export class ApiError extends HttpException {
  constructor(
    status: HttpStatus,
    code: `${string}.${string}`,
    message: string,
    fields?: ApiErrorBody['fields'],
  ) {
    super({ code, message, ...(fields && { fields }) } satisfies ApiErrorBody, status);
  }
}
