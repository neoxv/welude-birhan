import { Global, Module } from '@nestjs/common';
import { AuditTrail } from './audit-trail.ts';

/** Global, because every module writes to the audit trail. */
@Global()
@Module({ providers: [AuditTrail], exports: [AuditTrail] })
export class AuditModule {}
