import { Inject, Injectable } from '@nestjs/common';
import { eq } from 'drizzle-orm';
import { Database } from '../../platform/database/database.ts';
import { row } from './tables.ts';

/** What a merge does with the rows from which people came. */
@Injectable()
export class ImportMerge {
  constructor(@Inject(Database) private readonly database: Database) {}

  /**
   * Lets the rows of one record lead to another of the same person. Call it within
   * `PeopleMerge.whileJoining`, so that no commit is under way.
   */
  async moveAll(from: string, to: string): Promise<void> {
    const { connection } = this.database;
    await connection.update(row).set({ personId: to }).where(eq(row.personId, from));
    await connection.update(row).set({ guardianId: to }).where(eq(row.guardianId, from));
  }
}
