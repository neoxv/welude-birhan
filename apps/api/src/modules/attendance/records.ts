import { randomUUID } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import type {
  AttendanceRecord,
  AttendanceStatus,
  Correction,
  NotHere,
} from '@wbssms/shared/attendance';
import { and, asc, eq, sql } from 'drizzle-orm';
import type { User } from '../../platform/access.ts';
import { Clock } from '../../platform/clock.ts';
import { Database } from '../../platform/database/database.ts';
import { AuditTrail, changesBetween } from '../audit/index.ts';
import { correction, record } from './tables.ts';

export type KeptRecord = typeof record.$inferSelect;
type NewRecord = Omit<typeof record.$inferInsert, 'id' | 'status'> & {
  status: AttendanceStatus;
};

/** PostgreSQL takes at most 65,535 values in one statement. */
const ROWS_AT_ONCE = 1_000;

/** What is recorded about each person at each Session. */
@Injectable()
export class Records {
  constructor(
    @Inject(Database) private readonly database: Database,
    @Inject(Clock) private readonly clock: Clock,
    @Inject(AuditTrail) private readonly audit: AuditTrail,
  ) {}

  /** Everything recorded at a Session, by the id of the person. */
  async of(sessionId: string): Promise<Map<string, KeptRecord>> {
    const rows = await this.database.connection
      .select()
      .from(record)
      .where(eq(record.sessionId, sessionId));
    return new Map(rows.map((row) => [row.personId, row]));
  }

  /** What is recorded about one person at a Session, or null if nothing is. */
  async find(sessionId: string, personId: string): Promise<AttendanceRecord | null> {
    const [found] = await this.database.connection
      .select()
      .from(record)
      .where(and(eq(record.sessionId, sessionId), eq(record.personId, personId)));
    return found?.status ? attendanceRecordFrom(found) : null;
  }

  /** Every correction made at a Session, by the id of the person, the first one first. */
  async correctionsOf(sessionId: string): Promise<Map<string, Correction[]>> {
    const rows = await this.database.connection
      .select({ personId: record.personId, made: correction })
      .from(correction)
      .innerJoin(record, eq(record.id, correction.recordId))
      .where(eq(record.sessionId, sessionId))
      .orderBy(asc(correction.sequence));
    const byPerson = new Map<string, Correction[]>();
    for (const { personId, made } of rows) {
      byPerson.set(personId, [
        ...(byPerson.get(personId) ?? []),
        {
          from: made.oldStatus,
          to: made.newStatus,
          reason: made.reason,
          correctedAt: made.correctedAt.toISOString(),
          correctedBy: made.correctedByUsername,
        },
      ]);
    }
    return byPerson;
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
      return { record: (await this.find(sessionId, personId))!, isRepeat: true };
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
    return { record: attendanceRecordFrom(added), isRepeat: false };
  }

  /**
   * Fixes the records of a Session that has just closed: whoever was expected and has none gets one,
   * and each keeps whether they were expected and their Section. Call it in the transaction that
   * closes the Session, which holds up any check-in.
   */
  async complete(
    sessionId: string,
    people: readonly {
      personId: string;
      sectionId: string | null;
      isExpected: boolean;
      ifMissing: NotHere | null;
    }[],
    closed: Pick<KeptRecord, 'recordedAt' | 'recordedBy' | 'recordedByUsername'>,
  ): Promise<void> {
    const before = await this.of(sessionId);
    const rows = people.map(({ personId, sectionId, isExpected, ifMissing }) => ({
      ...(before.get(personId) ?? {
        ...{ id: randomUUID(), sessionId, personId, status: ifMissing },
        ...closed,
      }),
      ...{ sectionId, isExpected },
    }));
    for (let start = 0; start < rows.length; start += ROWS_AT_ONCE) {
      await this.database.connection
        .insert(record)
        .values(rows.slice(start, start + ROWS_AT_ONCE))
        .onConflictDoUpdate({
          target: [record.sessionId, record.personId],
          set: {
            sectionId: sql`excluded.${sql.identifier(record.sectionId.name)}`,
            isExpected: sql`excluded.${sql.identifier(record.isExpected.name)}`,
          },
        });
    }
  }

  /** Changes or adds what is recorded about someone, and keeps what it was. Call it in a transaction. */
  async correct(
    before: KeptRecord | undefined,
    after: Pick<KeptRecord, 'sessionId' | 'personId' | 'status' | 'isExpected' | 'sectionId'>,
    { reason, user }: { reason: string; user: User },
  ): Promise<void> {
    const now = this.clock.now();
    const recordId = before?.id ?? randomUUID();
    if (before) {
      await this.database.connection
        .update(record)
        .set({ ...after, correctedAt: now })
        .where(eq(record.id, recordId));
    } else {
      await this.database.connection.insert(record).values({
        ...{ id: recordId, ...after, recordedAt: now, correctedAt: now },
        ...{ recordedBy: user.id, recordedByUsername: user.username },
      });
    }
    const oldStatus = before?.status ?? null;
    await this.database.connection.insert(correction).values({
      ...{ id: randomUUID(), recordId, oldStatus, newStatus: after.status, reason },
      ...{ correctedAt: now, correctedBy: user.id, correctedByUsername: user.username },
    });
    await this.audit.recordChange({
      action: 'attendance.record_corrected',
      recordType: 'attendance.record',
      recordId,
      personId: after.personId,
      changes: changesBetween(
        { status: oldStatus, reason: null },
        { status: after.status, reason },
        { sensitive: 'all' },
      ),
      details: { sessionId: after.sessionId },
    });
  }
}

/** The contract's view of a record that still says something. */
export const attendanceRecordFrom = (row: KeptRecord): AttendanceRecord => ({
  status: row.status!,
  recordedAt: row.recordedAt.toISOString(),
  method: row.method,
  reason: row.reason,
  recordedBy: row.recordedByUsername,
  isCorrected: row.correctedAt !== null,
});
