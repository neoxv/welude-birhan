import { Controller, Get, HttpStatus, Inject, Param, Query } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { AuditEntries, AuditEntry, AuditFilters, AuditSearch } from '@wbssms/shared/audit';
import { z } from 'zod';
import { Allow } from '../../platform/access.ts';
import { Refuses, Returns } from '../../platform/contract.ts';
import { AuditLog } from './audit-log.ts';

const EntryPath = z.object({ id: z.uuid() });

@ApiTags('Audit log')
@Allow('audit_log.view')
@Controller('audit-log')
export class AuditLogController {
  constructor(@Inject(AuditLog) private readonly log: AuditLog) {}

  /** Lists the entries that match all the filters, newest first, 50 at a time. */
  @Get('entries')
  @Returns(AuditEntries)
  @Refuses(HttpStatus.BAD_REQUEST, 'The last day is before the first')
  @Refuses(HttpStatus.NOT_FOUND, 'Nobody has this Member Number, or `before` is not an entry')
  search(@Query({ schema: AuditSearch }) search: AuditSearch) {
    return this.log.search(search);
  }

  /** Lists the users, record types and actions that occur in the log. */
  @Get('filters')
  @Returns(AuditFilters)
  filters() {
    return this.log.filters();
  }

  /** Shows one entry with the old and new values. */
  @Get('entries/:id')
  @Returns(AuditEntry)
  @Refuses(HttpStatus.NOT_FOUND, 'There is no such entry')
  show(@Param({ schema: EntryPath }) { id }: z.infer<typeof EntryPath>) {
    return this.log.find(id);
  }
}
