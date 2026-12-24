/** The public interface of the audit trail: everything other modules may use. */
export { AuditModule as default } from './audit.module.ts';
export { AuditTrail } from './audit-trail.ts';
export { ChangeHistory } from './change-history.ts';
export { type Changes, changesBetween, type Json, SENSITIVE } from './changes.ts';
export { RecordNames } from './record-names.ts';
export { personIds } from './person-ids.ts';
