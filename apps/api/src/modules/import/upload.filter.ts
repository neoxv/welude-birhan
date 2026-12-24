import {
  type ArgumentsHost,
  BadRequestException,
  Catch,
  type ExceptionFilter,
  HttpStatus,
  PayloadTooLargeException,
  UnsupportedMediaTypeException,
} from '@nestjs/common';
import { MAX_IMPORT_BYTES } from '@wbssms/shared/import';
import type { Response } from 'express';
import { ApiError } from '../../platform/api-error.ts';

type Refusal = BadRequestException | PayloadTooLargeException | UnsupportedMediaTypeException;

/**
 * Says in our own words why a file could not be received. Only the library that receives files throws
 * these exceptions. All other refusals are an `ApiError`, and go their usual way.
 */
@Catch(BadRequestException, PayloadTooLargeException, UnsupportedMediaTypeException)
export class UploadFilter implements ExceptionFilter<Refusal> {
  catch(refusal: Refusal, host: ArgumentsHost): void {
    const answer =
      refusal instanceof PayloadTooLargeException
        ? new ApiError(
            HttpStatus.PAYLOAD_TOO_LARGE,
            'import.file_too_large',
            `The file has more than ${MAX_IMPORT_BYTES} bytes`,
          )
        : new ApiError(
            HttpStatus.BAD_REQUEST,
            'import.upload_failed',
            'The request does not have one complete file in the field `file`',
          );
    const response = host.switchToHttp().getResponse<Response>();
    response.status(answer.getStatus()).json(answer.getResponse());
  }
}
