import { randomUUID } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import { hasCome } from '@wbssms/shared/attendance';
import { and, eq, inArray, isNotNull, sql } from 'drizzle-orm';
import { Database } from '../../platform/database/database.ts';
import type { KeptRecord } from './records.ts';
import { record, session } from './tables.ts';

/** Joins the attendance of two records of the same person. */
@Injectable()
export class AttendanceMerge {
  constructor(@Inject(Database) private readonly database: Database) {}

  /** At how many Sessions something is recorded about each of these people, and about both. */
  async compare(one: string, other: string) {
    const rows = await this.database.connection
      .select({ sessionId: record.sessionId, personId: record.personId })
      .from(record)
      .where(and(inArray(record.personId, [one, other]), isNotNull(record.status)));
    const sessionsOf = (id: string) =>
      new Set(rows.filter(({ personId }) => personId === id).map(({ sessionId }) => sessionId));
    const [a, b] = [sessionsOf(one), sessionsOf(other)];
    return { sessions: [a.size, b.size] as const, shared: [...a].filter((id) => b.has(id)).length };
  }

  /**
   * Gives everything that is recorded about one person to another, whatever the state of the Session:
   * this is no correction, so a lock does not stop it. Where both are on record, `countsBefore` says
   * which is kept. If either was expected, so is the one that is kept. The other record stays with
   * `from` and says nothing any more. What it said is kept beside it.
   *
   * The caller checks who may do this, holds the transaction and logs the merge. Nobody is checked in
   * until that transaction ends, so this belongs late in it.
   */
  async moveAll(from: string, to: string): Promise<void> {
    // Waits for each check-in, closing and correction under way, and holds up the next ones. A lock on
    // the records would not do, because those are about to add records that cannot be seen yet.
    await this.database.connection.execute(sql`LOCK TABLE ${session} IN EXCLUSIVE MODE`);
    const rows = await this.database.connection
      .select()
      .from(record)
      .where(inArray(record.personId, [from, to]))
      .for('update');
    const existing = new Map(
      rows.filter(({ personId }) => personId === to).map((row) => [row.sessionId, row]),
    );
    const alone: string[] = [];
    for (const moving of rows.filter(({ personId }) => personId === from)) {
      const other = existing.get(moving.sessionId);
      if (!other) {
        alone.push(moving.id);
        continue;
      }
      const isKept = countsBefore(moving, other);
      const [kept, dropped] = isKept ? [moving, other] : [other, moving];
      if (dropped.isExpected && !kept.isExpected) {
        await this.#set(kept.id, { isExpected: true, sectionId: dropped.sectionId });
      }
      if (dropped.status !== null) {
        await this.#set(dropped.id, { status: null, statusBeforeMerge: dropped.status });
      }
      if (isKept) await this.#exchange(moving, other);
    }
    if (alone.length > 0) {
      await this.database.connection
        .update(record)
        .set({ personId: to })
        .where(inArray(record.id, alone));
    }
  }

  /** Two records of one person at a Session are never allowed, not even for a moment. */
  async #exchange(one: KeptRecord, other: KeptRecord): Promise<void> {
    await this.#set(other.id, { personId: randomUUID() });
    await this.#set(one.id, { personId: other.personId });
    await this.#set(other.id, { personId: one.personId });
  }

  async #set(id: string, change: Partial<KeptRecord>): Promise<void> {
    await this.database.connection.update(record).set(change).where(eq(record.id, id));
  }
}

/**
 * Whether the first record is the one to keep of two, and not the second, which is preferred if they
 * tell the same. Having come counts most, even if the other was corrected not to have: that may be
 * how someone put right who of the two it was. Then what an officer has corrected, the last time if
 * both were, and then the earlier check-in.
 */
function countsBefore(one: KeptRecord, other: KeptRecord): boolean {
  if (weight(one) !== weight(other)) return weight(one) > weight(other);
  if (one.correctedAt || other.correctedAt) {
    return (one.correctedAt?.getTime() ?? 0) > (other.correctedAt?.getTime() ?? 0);
  }
  return weight(one) === CAME && one.recordedAt < other.recordedAt;
}

const CAME = 2;

/** How much a record says: that someone came, that they did not, or nothing. */
function weight({ status }: KeptRecord): number {
  if (status === null) return 0;
  return hasCome(status) ? CAME : 1;
}
