import { randomUUID } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import type { IsoDate } from '@wbssms/shared/calendar';
import { and, gte, isNull, lte, or } from 'drizzle-orm';
import type { AnyPgColumn } from 'drizzle-orm/pg-core';
import { Database } from '../../platform/database/database.ts';
import { sectionPeriod } from './tables.ts';

/**
 * Which Section each person belonged to, and when. The database refuses two periods of the same
 * person on the same day.
 */
@Injectable()
export class SectionPeriods {
  constructor(@Inject(Database) private readonly database: Database) {}

  /** Begins the first period of a person. Call it in the transaction that records them. */
  async begin(personId: string, sectionId: string, startsOn: IsoDate): Promise<void> {
    await this.database.connection
      .insert(sectionPeriod)
      .values({ id: randomUUID(), personId, sectionId, startsOn });
  }
}

/** For a join: the period that covers this day. A person has at most one. */
export const covers = (
  day: IsoDate,
  period: Record<'startsOn' | 'endsOn', AnyPgColumn> = sectionPeriod,
) => and(lte(period.startsOn, day), or(isNull(period.endsOn), gte(period.endsOn, day)));
