import { Inject, Injectable } from '@nestjs/common';
import { and, eq, inArray } from 'drizzle-orm';
import { Database } from '../../platform/database/database.ts';
import { LinkedPeople } from './linked-people.ts';
import { linkedPerson } from './tables.ts';

/** What a merge does with the links between user accounts and people. */
@Injectable()
export class LinkMerge {
  constructor(
    @Inject(Database) private readonly database: Database,
    @Inject(LinkedPeople) private readonly linkedPeople: LinkedPeople,
  ) {}

  /** Whether the user is, or was ever said to be, one of these people. */
  async isOneOf(accountId: string, personIds: readonly string[]): Promise<boolean> {
    const links = await this.database.connection
      .select({ id: linkedPerson.id })
      .from(linkedPerson)
      .where(
        and(eq(linkedPerson.accountId, accountId), inArray(linkedPerson.personId, [...personIds])),
      )
      .limit(1);
    return links.length > 0;
  }

  /**
   * Gives every link with one record to another of the same person. Ended ones too: they still say
   * whom a user cannot decide about, and a merge must not open a way around that. Call it within
   * `PeopleMerge.whileJoining`, which holds off whoever links an account.
   */
  async moveAll(from: string, to: string): Promise<void> {
    const moved = await this.database.connection
      .update(linkedPerson)
      .set({ personId: to })
      .where(eq(linkedPerson.personId, from))
      .returning({ accountId: linkedPerson.accountId, endedAt: linkedPerson.endedAt });
    for (const { accountId } of moved.filter(({ endedAt }) => endedAt === null)) {
      await this.linkedPeople.logMove(accountId, from, to);
    }
  }
}
