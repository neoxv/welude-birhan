import { randomUUID } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import { daysAfter, type IsoDate } from '@wbssms/shared/calendar';
import { and, asc, eq } from 'drizzle-orm';
import { coversDay } from '../../platform/database/covers-day.ts';
import { Database } from '../../platform/database/database.ts';
import { givingWay } from '../../platform/database/joined-periods.ts';
import { endedBefore, isReplaced, type Period } from '../../platform/database/periods.ts';
import { sectionPeriod } from './tables.ts';

type Row = typeof sectionPeriod.$inferSelect;
export type SectionPeriodOnRecord = Period &
  Pick<Row, 'id' | 'sectionId' | 'reason' | 'decisionReference' | 'decidedAt'>;

/**
 * Which Section each person belonged to, and when. The database refuses two periods of the same
 * person on the same day.
 */
@Injectable()
export class SectionPeriods {
  constructor(@Inject(Database) private readonly database: Database) {}

  /**
   * Begins the first period of a person. Call it in the transaction that records them. It lasts until
   * a move that is planned already, if there is one.
   */
  async begin(personId: string, sectionId: string, startsOn: IsoDate): Promise<void> {
    const planned = (await this.of(personId)).find((period) => !isReplaced(period));
    const endsOn = planned && daysAfter(planned.startsOn, -1);
    await this.database.connection
      .insert(sectionPeriod)
      .values({ id: randomUUID(), personId, sectionId, startsOn, endsOn });
  }

  /** All periods of a person, the first one first. */
  async of(personId: string): Promise<SectionPeriodOnRecord[]> {
    const found = await this.database.connection
      .select()
      .from(sectionPeriod)
      .where(eq(sectionPeriod.personId, personId))
      .orderBy(asc(sectionPeriod.startsOn));
    return found.map((row) => ({ ...row, changeId: row.id }));
  }

  /** Gives the person another Section from a day on, in place of whatever was on record. */
  async move(
    personId: string,
    to: Pick<Row, 'sectionId' | 'startsOn' | 'reason' | 'decisionReference' | 'decidedAt'>,
  ): Promise<void> {
    const { change, affected } = endedBefore(sectionPeriod, to.startsOn);
    await this.database.connection
      .update(sectionPeriod)
      .set(change)
      .where(and(eq(sectionPeriod.personId, personId), affected));
    await this.database.connection
      .insert(sectionPeriod)
      .values({ ...to, id: randomUUID(), personId });
  }

  /**
   * Gives the periods of one record to another of the same person. Those of `holding`, which is one of
   * the two, hold from their first day on, and the others before. Call it in the transaction of the
   * merge.
   */
  async join(from: string, to: string, holding: string): Promise<void> {
    const [holds, other] = holding === from ? [from, to] : [to, from];
    for (const { id, endsOn } of givingWay(await this.of(other), await this.of(holds))) {
      await this.database.connection
        .update(sectionPeriod)
        .set({ endsOn })
        .where(eq(sectionPeriod.id, id));
    }
    await this.database.connection
      .update(sectionPeriod)
      .set({ personId: to })
      .where(eq(sectionPeriod.personId, from));
  }
}

/** For a join: the period that covers this day. A person has at most one. */
export const covers = (day: IsoDate, period: Parameters<typeof coversDay>[0] = sectionPeriod) =>
  coversDay(period, day);
