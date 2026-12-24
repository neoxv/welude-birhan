import { randomUUID } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import type { IsoDate } from '@wbssms/shared/calendar';
import { and, eq, gte, isNull, or, sql } from 'drizzle-orm';
import { Database } from '../../platform/database/database.ts';
import { categoryPeriod, statusPeriod } from './tables.ts';

type Row = typeof statusPeriod.$inferSelect;
type NewStatus = Pick<Row, 'status' | 'startsOn'> &
  Partial<Pick<Row, 'endsOn' | 'probationEndsOn'>>;
export type NewStatuses = readonly [NewStatus, ...NewStatus[]];

/**
 * Which Category and Status a Membership has, and when. The database refuses two of a kind on the
 * same day. Call these in the transaction that records why.
 */
@Injectable()
export class Periods {
  constructor(@Inject(Database) private readonly database: Database) {}

  /**
   * Gives the Membership a Category from this day on, in place of whatever was on record. Without a
   * Form it follows from the age.
   */
  async setCategory(
    membershipId: string,
    { category, startsOn }: Pick<typeof categoryPeriod.$inferSelect, 'category' | 'startsOn'>,
    formId?: string,
  ): Promise<void> {
    await this.#makeWay(categoryPeriod, membershipId, startsOn);
    await this.database.connection
      .insert(categoryPeriod)
      .values({ id: randomUUID(), membershipId, category, startsOn, formId });
  }

  /**
   * Gives the Membership one Status or several that follow each other, in place of whatever was on
   * record from the first day on. Give each but the last its last day, and begin the next on the day
   * after. So there is a Status on every day, and no job has to end one.
   */
  async setStatuses(membershipId: string, statuses: NewStatuses, formId: string): Promise<void> {
    await this.#makeWay(statusPeriod, membershipId, statuses[0].startsOn);
    await this.database.connection
      .insert(statusPeriod)
      .values(statuses.map((status) => ({ ...status, id: randomUUID(), membershipId, formId })));
  }

  /** Ends the period on the day before. Later ones that have not begun stay, but cover no day. */
  async #makeWay(
    table: typeof categoryPeriod | typeof statusPeriod,
    membershipId: string,
    from: IsoDate,
  ): Promise<void> {
    await this.database.connection
      .update(table)
      .set({ endsOn: sql`greatest(${from}::date, ${table.startsOn}) - 1` })
      .where(
        and(
          eq(table.membershipId, membershipId),
          or(isNull(table.endsOn), gte(table.endsOn, from)),
        ),
      );
  }
}
