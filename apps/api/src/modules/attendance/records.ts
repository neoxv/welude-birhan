import { randomUUID } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import type { AttendanceRecord } from '@wbssms/shared/attendance';
import { and, eq } from 'drizzle-orm';
import { Database } from '../../platform/database/database.ts';
import { AuditTrail, changesBetween } from '../audit/index.ts';
import { record } from './tables.ts';

type NewRecord = Omit<typeof record.$inferInsert, 'id'>;

/** What is recorded about each person at each Session. */
@Injectable()
export class Records {
  constructor(
    @Inject(Database) private readonly database: Database,
    @Inject(AuditTrail) private readonly audit: AuditTrail,
  ) {}

  /** Everything recorded at a Session, by the id of the person. */
  async of(sessionId: string): Promise<Map<string, AttendanceRecord>> {
    const rows = await this.database.connection
      .select()
      .from(record)
      .where(eq(record.sessionId, sessionId));
    return new Map(rows.map((row) => [row.personId, recordFrom(row)]));
  }

  /**
   * Records someone who has come, unless they are on record already: then it answers with that. If two
   * operators do this at the same moment, the second waits for the first. Call it in a transaction.
   */
  async add(coming: NewRecord): Promise<{ record: AttendanceRecord; isRepeat: boolean }> {
    const { sessionId, personId, status, method, reason } = coming;
    const [added] = await this.database.connection
      .insert(record)
      .values({ ...coming, id: randomUUID() })
      .onConflictDoNothing({ target: [record.sessionId, record.personId] })
      .returning();
    if (!added) {
      const [first] = await this.database.connection
        .select()
        .from(record)
        .where(and(eq(record.sessionId, sessionId), eq(record.personId, personId)));
      return { record: recordFrom(first!), isRepeat: true };
    }
    await this.audit.recordChange({
      action: 'attendance.person_checked_in',
      recordType: 'attendance.record',
      recordId: added.id,
      personId,
      changes: changesBetween(
        null,
        { sessionId, status, method: method ?? null, reason: reason ?? null },
        { sensitive: ['status', 'reason'] },
      ),
    });
    return { record: recordFrom(added), isRepeat: false };
  }
}

const recordFrom = (row: typeof record.$inferSelect): AttendanceRecord => ({
  status: row.status,
  recordedAt: row.recordedAt.toISOString(),
  method: row.method,
  reason: row.reason,
  recordedBy: row.recordedByUsername,
});
