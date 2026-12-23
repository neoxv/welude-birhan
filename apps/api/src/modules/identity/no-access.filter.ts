import {
  type ArgumentsHost,
  Catch,
  type ExceptionFilter,
  HttpStatus,
  Inject,
  Logger,
} from '@nestjs/common';
import type { ApiErrorBody } from '@wbssms/shared/errors';
import type { Request, Response } from 'express';
import { NoAccess } from '../../platform/access.ts';
import { AuditTrail } from '../audit/index.ts';

/** Logs every refusal, whether it came from the guard or from inside a module. */
@Catch(NoAccess)
export class NoAccessFilter implements ExceptionFilter<NoAccess> {
  private readonly logger = new Logger(NoAccessFilter.name);

  constructor(@Inject(AuditTrail) private readonly audit: AuditTrail) {}

  async catch(refusal: NoAccess, host: ArgumentsHost): Promise<void> {
    const http = host.switchToHttp();
    const { method, route } = http.getRequest<Request & { route: { path: string } }>();
    const response = http.getResponse<Response>();
    try {
      await this.audit.recordEvent({
        action: 'identity.access_refused',
        personId: refusal.personId,
        // The pattern of the route, such as /api/people/:id. What was typed may hold a name.
        details: { method, path: route.path, needed: [...refusal.needed] },
      });
    } catch (error) {
      // Nest does not wait for a filter, so an error that left it would answer nobody.
      this.logger.error('A refusal could not be logged', error);
      const answer: ApiErrorBody = {
        code: 'app.unexpected',
        message: 'The refusal could not be logged',
      };
      response.status(HttpStatus.INTERNAL_SERVER_ERROR).json(answer);
      return;
    }
    response.status(refusal.getStatus()).json(refusal.getResponse());
  }
}
