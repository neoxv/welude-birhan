import { randomUUID } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import { and, eq, inArray, isNotNull } from 'drizzle-orm';
import { Database } from '../../platform/database/database.ts';
import type { KeptRecord } from './records.ts';
import { record } from './tables.ts';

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
   * this is no correction, so a lock does not stop it. Where both are on record, whoever came first
   * is kept, and otherwise what is known about `to`. The other record stays with `from` and says
   * nothing any more. The caller checks who may do this, holds the transaction and logs the merge.
   */
  async moveAll(from: string, to: string): Promise<void> {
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
      if (!other) alone.push(moving.id);
      else if (countsBefore(moving, other)) await this.#exchange(moving, other);
      else await this.#set(moving.id, { status: null });
    }
    if (alone.length > 0) {
      await this.database.connection
        .update(record)
        .set({ personId: to })
        .where(inArray(record.id, alone));
    }
  }

  /** Two records of one person at a Session are never allowed, not even for a moment. */
  async #exchange(kept: KeptRecord, other: KeptRecord): Promise<void> {
    await this.#set(other.id, { status: null, personId: randomUUID() });
    await this.#set(kept.id, { personId: other.personId });
    await this.#set(other.id, { personId: kept.personId });
  }

  async #set(id: string, change: Partial<Pick<KeptRecord, 'status' | 'personId'>>): Promise<void> {
    await this.database.connection.update(record).set(change).where(eq(record.id, id));
  }
}

const came = ({ status }: KeptRecord) => status === 'present' || status === 'late';

/** Whether the first record tells more than the second, which is preferred if they tell the same. */
function countsBefore(one: KeptRecord, other: KeptRecord): boolean {
  if (came(one) && came(other)) return one.recordedAt < other.recordedAt;
  return came(one) || (one.status !== null && other.status === null);
}
