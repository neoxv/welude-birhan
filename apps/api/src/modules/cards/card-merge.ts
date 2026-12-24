import { Inject, Injectable } from '@nestjs/common';
import { and, eq, isNull } from 'drizzle-orm';
import { Database } from '../../platform/database/database.ts';
import { CardCodes } from './card-codes.ts';
import { code } from './tables.ts';

/** What a merge does with the codes on Member Cards. */
@Injectable()
export class CardMerge {
  constructor(
    @Inject(Database) private readonly database: Database,
    @Inject(CardCodes) private readonly codes: CardCodes,
  ) {}

  /** Who of these people has a card that works. */
  async withCard(personIds: readonly string[]): Promise<Set<string>> {
    const codes = await this.codes.latestOf(personIds);
    return new Set(
      [...codes.values()].filter(({ cancelledAt }) => !cancelledAt).map(({ personId }) => personId),
    );
  }

  /**
   * Gives every code of one record to another of the same person, cancelled ones too. Both cards go
   * on working, for nobody has to bring one back. The one of the kept record is printed again; if it
   * has none that works, that of the other is. Call it within `PeopleMerge.whileJoining`.
   */
  async moveAll(from: string, to: string): Promise<void> {
    const { connection } = this.database;
    const working = await this.withCard([to]);
    if (working.has(to)) {
      await connection
        .update(code)
        .set({ isExtra: true })
        .where(and(eq(code.personId, from), isNull(code.cancelledAt)));
    }
    await connection.update(code).set({ personId: to }).where(eq(code.personId, from));
  }
}
