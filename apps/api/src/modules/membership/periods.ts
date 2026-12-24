import { randomUUID } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import type { IsoDate } from '@wbssms/shared/calendar';
import type { Category, Status } from '@wbssms/shared/standing';
import { and, asc, eq } from 'drizzle-orm';
import { Database } from '../../platform/database/database.ts';
import { endedBefore, type Period } from '../../platform/database/periods.ts';
import { categoryPeriod, statusPeriod } from './tables.ts';

type Row = typeof statusPeriod.$inferSelect;
type NewStatus = Pick<Row, 'status' | 'startsOn'> &
  Partial<Pick<Row, 'endsOn' | 'probationEndsOn'>>;
export type NewStatuses = readonly [NewStatus, ...NewStatus[]];

interface OnRecord extends Period {
  id: string;
  formId: string | null;
  decisionId: string | null;
}
export interface CategoryPeriod extends OnRecord {
  category: Category;
}
export interface StatusPeriod extends OnRecord {
  status: Status;
  probationEndsOn: IsoDate | null;
}

/** What led to a period: a Form or a decision, by its id. */
type Source = { formId: string } | { decisionId: string };

/**
 * Which Category and Status a Membership has, and when. The database refuses two of a kind on the
 * same day. Call these in the transaction that records why.
 */
@Injectable()
export class Periods {
  constructor(@Inject(Database) private readonly database: Database) {}

  /** All Categories on record, the first one first. */
  async categories(membershipId: string): Promise<CategoryPeriod[]> {
    const found = await this.database.connection
      .select()
      .from(categoryPeriod)
      .where(eq(categoryPeriod.membershipId, membershipId))
      .orderBy(asc(categoryPeriod.startsOn));
    return found.map((row) => ({ ...row, changeId: changeOf(row) }));
  }

  /** All Statuses on record, the first one first. */
  async statuses(membershipId: string): Promise<StatusPeriod[]> {
    const found = await this.database.connection
      .select()
      .from(statusPeriod)
      .where(eq(statusPeriod.membershipId, membershipId))
      .orderBy(asc(statusPeriod.startsOn));
    return found.map((row) => ({ ...row, changeId: changeOf(row) }));
  }

  /**
   * Gives the Membership a Category from this day on, in place of whatever was on record. Without a
   * source it follows from the age.
   */
  async setCategory(
    membershipId: string,
    { category, startsOn }: Pick<typeof categoryPeriod.$inferSelect, 'category' | 'startsOn'>,
    source?: Source,
  ): Promise<void> {
    await this.#makeWay(categoryPeriod, membershipId, startsOn);
    await this.database.connection
      .insert(categoryPeriod)
      .values({ id: randomUUID(), membershipId, category, startsOn, ...source });
  }

  /**
   * Gives the Membership one Status or several that follow each other, in place of whatever was on
   * record from the first day on. Give each but the last its last day, and begin the next on the day
   * after. So there is a Status on every day, and no job has to end one.
   */
  async setStatuses(membershipId: string, statuses: NewStatuses, source: Source): Promise<void> {
    await this.#makeWay(statusPeriod, membershipId, statuses[0].startsOn);
    await this.database.connection
      .insert(statusPeriod)
      .values(statuses.map((status) => ({ ...status, id: randomUUID(), membershipId, ...source })));
  }

  async #makeWay(
    table: typeof categoryPeriod | typeof statusPeriod,
    membershipId: string,
    from: IsoDate,
  ): Promise<void> {
    const { change, affected } = endedBefore(table, from);
    await this.database.connection
      .update(table)
      .set(change)
      .where(and(eq(table.membershipId, membershipId), affected));
  }
}

const changeOf = ({ id, formId, decisionId }: Pick<Row, 'id' | 'formId' | 'decisionId'>) =>
  decisionId ?? formId ?? id;
