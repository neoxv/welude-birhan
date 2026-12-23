import { Inject, Injectable } from '@nestjs/common';
import { and, desc, inArray, lt } from 'drizzle-orm';
import { Database } from '../../platform/database/database.ts';
import type { AuditChange } from './audit-trail.ts';
import { entry } from './tables.ts';

type RecordType = AuditChange['recordType'];
type Entry = typeof entry.$inferSelect & { recordType: string; recordId: string };

/** Lets a module show what the audit trail knows about its own records. */
@Injectable()
export class ChangeHistory {
  constructor(@Inject(Database) private readonly database: Database) {}

  /**
   * The latest entries about records of these types, the newest first. `next` is null at the end of
   * the history, and otherwise the `before` that leads to earlier ones.
   */
  async of(
    recordTypes: readonly RecordType[],
    { before, limit }: { before?: number | undefined; limit: number },
  ): Promise<{ entries: Entry[]; next: number | null }> {
    const found = (await this.database.connection
      .select()
      .from(entry)
      .where(
        and(
          inArray(entry.recordType, [...recordTypes]),
          before === undefined ? undefined : lt(entry.sequence, before),
        ),
      )
      .orderBy(desc(entry.sequence))
      // One more than asked for tells whether there are earlier ones.
      .limit(limit + 1)) as Entry[];
    const entries = found.slice(0, limit);
    return { entries, next: found.length > limit ? entries.at(-1)!.sequence : null };
  }
}
