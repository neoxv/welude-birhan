import { Global, Module } from '@nestjs/common';
import { AuditLogController } from './audit-log.controller.ts';
import { AuditLog } from './audit-log.ts';
import { AuditTrail } from './audit-trail.ts';
import { ChangeHistory } from './change-history.ts';
import { RecordNames } from './record-names.ts';

/** Global, because every module writes to the audit trail. */
@Global()
@Module({
  controllers: [AuditLogController],
  providers: [AuditTrail, AuditLog, ChangeHistory, RecordNames],
  exports: [AuditTrail, ChangeHistory, RecordNames],
})
export class AuditModule {}
