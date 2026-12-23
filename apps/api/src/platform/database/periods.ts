import { type IsoDate, monthsAfter } from '@wbssms/shared/calendar';
import { MONTHS_AHEAD } from '@wbssms/shared/decisions';
import { gte, isNull, or, sql } from 'drizzle-orm';
import type { AnyPgColumn } from 'drizzle-orm/pg-core';

/**
 * Dated periods that follow each other, such as the Statuses of a Member. `endsOn` is the last day,
 * or null while no end is known. A period that was replaced before it began ends on the day before
 * it: it covers no day.
 */
export interface Period {
  startsOn: IsoDate;
  endsOn: IsoDate | null;
  /** What led to it, such as a decision. One change may lead to several periods in a row. */
  changeId: string;
}

export interface Place<T> {
  /** The period that covers the day. */
  present: T | undefined;
  /** The first day that a change can have now. Undefined if there are no periods. */
  earliest: IsoDate | undefined;
  /** The first day of a change that is still to come, which one on this day would replace. */
  replaces: IsoDate | undefined;
  /** Why nothing can change on this day. */
  problem: 'before_beginning' | 'later_change' | 'too_far_ahead' | undefined;
}

/**
 * Where a change on `day` would fit among the periods of one kind. This is the rule for the dates of
 * all decisions. Changes follow each other: once a change has begun, nothing may be dated before it,
 * because it was decided on what was so then. Until then, whatever is recorded for an earlier day
 * takes its place. What follows a change by itself, such as the return from a leave, is a part of
 * that change and not one of its own.
 */
export function placeFor<T extends Period>(
  periods: readonly T[],
  day: IsoDate,
  today: IsoDate,
): Place<T> {
  const covering = periods.filter((period) => !isReplaced(period));
  const changes = new Map<string, IsoDate>();
  for (const { changeId, startsOn } of covering) {
    const known = changes.get(changeId);
    if (!known || startsOn < known) changes.set(changeId, startsOn);
  }
  const firstDays = [...changes.values()].sort();
  const beginning = firstDays[0];
  const earliest = firstDays.findLast((first) => first <= today) ?? beginning;
  return {
    present: covering.find(
      ({ startsOn, endsOn }) => startsOn <= day && (endsOn === null || day <= endsOn),
    ),
    earliest,
    replaces: firstDays.find((first) => first > day),
    problem:
      beginning !== undefined && day < beginning
        ? 'before_beginning'
        : earliest !== undefined && day < earliest
          ? 'later_change'
          : isTooFarAhead(day, today)
            ? 'too_far_ahead'
            : undefined,
  };
}

/** Most likely a slip of the pen, such as a wrong year. */
export const isTooFarAhead = (day: IsoDate, today: IsoDate): boolean =>
  day > monthsAfter(today, MONTHS_AHEAD);

export const isReplaced = ({ startsOn, endsOn }: Pick<Period, 'startsOn' | 'endsOn'>): boolean =>
  endsOn !== null && endsOn < startsOn;

/**
 * For an update that makes room for a change on this day: periods end on the day before. Those that
 * would begin later stay on record, but cover no day.
 */
export const endedBefore = (period: Record<'startsOn' | 'endsOn', AnyPgColumn>, day: IsoDate) => ({
  change: { endsOn: sql`greatest(${day}::date, ${period.startsOn}) - 1` },
  affected: or(isNull(period.endsOn), gte(period.endsOn, day)),
});
