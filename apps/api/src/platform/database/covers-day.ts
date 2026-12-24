import type { IsoDate } from '@wbssms/shared/calendar';
import { and, gte, isNull, lte, or, type SQL } from 'drizzle-orm';
import type { AnyPgColumn } from 'drizzle-orm/pg-core';

/** For a query on dated periods, whose `endsOn` is the last day or null: those that cover this day. */
export const coversDay = (period: Record<'startsOn' | 'endsOn', AnyPgColumn>, day: IsoDate | SQL) =>
  and(lte(period.startsOn, day), or(isNull(period.endsOn), gte(period.endsOn, day)));
