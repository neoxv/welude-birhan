import { Global, Module } from '@nestjs/common';
import { AuditTrail } from './audit-trail.ts';
import { ChangeHistory } from './change-history.ts';

/** Global, because every module writes to the audit trail. */
@Global()
@Module({ providers: [AuditTrail, ChangeHistory], exports: [AuditTrail, ChangeHistory] })
export class AuditModule {}
