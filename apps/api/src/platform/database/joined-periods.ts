import { daysAfter, type IsoDate } from '@wbssms/shared/calendar';
import { isReplaced, type Period, plansApart, withoutPlans, withPlans } from './periods.ts';

/*
 * What becomes of dated periods, such as the Statuses of a Member, when two records of one person are
 * joined. On the days on which both have one, those of one record hold, and the other record tells
 * what was so before. Nothing is decided anew, so nobody gets a standing that was never recorded.
 */

/** Those that cover a day, the first one first. */
export const covering = <T extends Period>(periods: readonly T[]): T[] =>
  periods
    .filter((period) => !isReplaced(period))
    .sort((one, other) => one.startsOn.localeCompare(other.startsOn));

export const firstDayOf = (periods: readonly Period[]): IsoDate | undefined =>
  covering(periods)[0]?.startsOn;

/** Whether both say the same about every day on which both say something, by `valueOf`. */
export function agree<T extends Period>(
  one: readonly T[],
  other: readonly T[],
  valueOf: (period: T) => string,
): boolean {
  const [a, b] = [firstDayOf(one), firstDayOf(other)];
  if (a === undefined || b === undefined) return true;
  const from = laterOf(a, b);
  const steps = (periods: readonly T[]) => {
    const values: [IsoDate, string][] = [];
    for (const period of covering(periods)) {
      if (period.endsOn !== null && period.endsOn < from) continue;
      const value = valueOf(period);
      if (values.at(-1)?.[1] !== value) values.push([laterOf(period.startsOn, from), value]);
    }
    return JSON.stringify(values);
  };
  return steps(one) === steps(other);
}

/**
 * The periods of the other record, so that they end before those that hold begin. One that is left
 * without a day has given way for good: no decision that is called off brings it back.
 */
export function givingWay<T extends Period>(periods: readonly T[], holding: readonly T[]): T[] {
  const from = firstDayOf(holding);
  if (from === undefined) return [...periods];
  return periods.map((period) => {
    if (isReplaced(period) || (period.endsOn !== null && period.endsOn < from)) return period;
    return period.startsOn < from
      ? { ...period, endsOn: daysAfter(from, -1) }
      : { ...period, endsOn: daysAfter(period.startsOn, -1), replacedBy: null };
  });
}

/** Both together, the first one first. */
export const joined = <T extends Period>(holding: readonly T[], other: readonly T[]): T[] =>
  covering([...givingWay(other, holding), ...holding]);

/**
 * The periods of both after the merge. What is still to come is taken from one of them, and what the
 * other had planned gives way for good, as it does to a later decision about the same person.
 */
export function afterJoining<T extends Period>(
  { holding, other, plansOf }: { holding: readonly T[]; other: readonly T[]; plansOf: Side },
  today: IsoDate,
): { holding: T[]; other: T[] } {
  if (plansOf === 'holding') return { holding: [...holding], other: givingWay(other, holding) };
  const before = withoutPlans(holding, today);
  const { now, plans } = plansApart(other, today);
  const together = withPlans([...before, ...givingWay(now, before)], plans, today);
  const isOfHolding = new Set(holding.map(({ id }) => id));
  return {
    holding: together.filter(({ id }) => isOfHolding.has(id)),
    other: together.filter(({ id }) => !isOfHolding.has(id)),
  };
}
type Side = 'holding' | 'other';

/** Whose plans go on: those of the one that has any, and of two, those that were recorded last. */
export function plansToKeep<T extends Period>(
  holding: readonly T[],
  other: readonly T[],
  today: IsoDate,
  recordedAt: (period: T) => Date | null | undefined,
): Side {
  const last = (periods: readonly T[]) =>
    Math.max(
      ...plansApart(periods, today).plans.map(([first]) => recordedAt(first)?.getTime() ?? 0),
    );
  return last(other) > last(holding) ? 'other' : 'holding';
}

const laterOf = (one: IsoDate, other: IsoDate): IsoDate => (one > other ? one : other);
