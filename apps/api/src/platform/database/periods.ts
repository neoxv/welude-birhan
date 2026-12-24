import { daysAfter, type IsoDate, monthsAfter } from '@wbssms/shared/calendar';
import { MONTHS_AHEAD } from '@wbssms/shared/decisions';

/**
 * Dated periods that follow each other, such as the Statuses of a Member. `endsOn` is the last day,
 * or null while no end is known. A period that was replaced before it began ends on the day before
 * it: it covers no day.
 *
 * All rules here are calculations on the periods of one kind of one person, the ones on record and
 * those that a change adds. `stepsBetween` tells what then has to be stored.
 */
export interface Period {
  id: string;
  startsOn: IsoDate;
  endsOn: IsoDate | null;
  /** What led to it, such as a decision. One change may lead to several periods in a row. */
  changeId: string;
  /** The day of that change. A Form can lead to a period that starts later than the Form. */
  changedOn: IsoDate;
  /** The change that took its place before it began. If that one is called off, it is back. */
  replacedBy: string | null;
}

/** Those of each owner, such as a person, in the order in which they are given. */
export function byOwner<T>(
  owners: readonly string[],
  periods: readonly T[],
  ownerOf: (period: T) => string,
): Map<string, T[]> {
  const found = new Map<string, T[]>(owners.map((id) => [id, []]));
  for (const period of periods) found.get(ownerOf(period))!.push(period);
  return found;
}

export interface Place<T> {
  /** The period that covers the day. */
  present: T | undefined;
  /** The first day that a change can have now. Undefined if there are no periods. */
  earliest: IsoDate | undefined;
  /** The first day of a change that is still to come, which one on this day would replace. */
  replaces: IsoDate | undefined;
  /** The last change that is still to come: its first period. Only this one can be called off. */
  plan: T | undefined;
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
  const covering = inForce(periods);
  const days = covering.map(({ changedOn }) => changedOn).sort();
  const beginning = days[0];
  const earliest = days.findLast((first) => first <= today) ?? beginning;
  const planId = lastPlan(periods, today);
  return {
    present: covering.find(
      ({ startsOn, endsOn }) => startsOn <= day && (endsOn === null || day <= endsOn),
    ),
    earliest,
    replaces: days.find((first) => first > day),
    plan: covering.find(({ changeId }) => changeId === planId),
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
 * The periods after a change, given as those that it leads to. It takes the place of everything from
 * its first day on. A change for a later day gives way for good; what else is replaced is back if
 * this one is called off.
 */
export function withChange<T extends Period>(
  periods: readonly T[],
  change: readonly [T, ...T[]],
  today: IsoDate,
): T[] {
  const [{ changeId, startsOn: from }] = change;
  let before = [...periods];
  for (let plan = lastPlan(before, today); plan; plan = lastPlan(before, today)) {
    if (before.some((period) => period.changeId === plan && period.changedOn <= from)) break;
    before = withoutChange(before, plan);
  }
  return inRow([
    ...before.map((period) =>
      isReplaced(period) || period.startsOn < from
        ? period
        : { ...replaced(period), replacedBy: changeId },
    ),
    ...change,
  ]);
}

/**
 * The same for a change that has begun, such as a Form filed today, and that takes nothing back that
 * is still to come. `revise` may add to the periods of such a plan what follows from the change.
 */
export function withChangeBeforePlans<T extends Period>(
  periods: readonly T[],
  change: readonly [T, ...T[]],
  today: IsoDate,
  revise: (plan: [T, ...T[]]) => [T, ...T[]] = (plan) => plan,
): T[] {
  const { now, plans } = plansApart(periods, today);
  return withPlans(withChange(now, change, today), plans.map(revise), today);
}

/** The changes that are still to come, the first one first, and the periods without them. */
export function plansApart<T extends Period>(
  periods: readonly T[],
  today: IsoDate,
): { now: T[]; plans: [T, ...T[]][] } {
  const plans: [T, ...T[]][] = [];
  let now = [...periods];
  for (let plan = lastPlan(now, today); plan; plan = lastPlan(now, today)) {
    const isOfPlan = ({ changeId }: T) => changeId === plan;
    // As they were decided, before anything replaced a part of them.
    plans.unshift(now.filter(isOfPlan).map(comesBack).sort(byFirstDay) as [T, ...T[]]);
    now = withoutChange(now, plan).filter((period) => !isOfPlan(period));
  }
  return { now, plans };
}

export const withPlans = <T extends Period>(
  periods: readonly T[],
  plans: readonly [T, ...T[]][],
  today: IsoDate,
): T[] => plans.reduce<T[]>((now, plan) => withChange(now, plan, today), [...periods]);

/**
 * The periods without the plans that are not possible, given what is so before each of them. Gives
 * their ids as well, the first one first.
 */
export function withPossiblePlans<T extends Period>(
  periods: readonly T[],
  isPossible: (first: T, before: readonly T[]) => boolean,
  today: IsoDate,
): { periods: T[]; impossible: string[] } {
  const { now, plans } = plansApart(periods, today);
  const refused: [T, ...T[]][] = [];
  const possible = plans.reduce<T[]>((before, plan) => {
    if (isPossible(plan[0], before)) return withChange(before, plan, today);
    refused.push(plan);
    return before;
  }, now);
  return {
    periods: [...possible, ...refused.flat().map(replaced)],
    impossible: refused.map(([{ changeId }]) => changeId),
  };
}

/** The periods as if this change had never been recorded. Its own cover no day. */
export const withoutChange = <T extends Period>(periods: readonly T[], changeId: string): T[] =>
  inRow(
    periods.map((period) => {
      if (period.changeId === changeId) return { ...replaced(period), replacedBy: null };
      return period.replacedBy === changeId ? comesBack(period) : period;
    }),
  );

/** The periods as if nothing were planned. What has begun is there with the end that it has. */
export function withoutPlans<T extends Period>(periods: readonly T[], today: IsoDate): T[] {
  let now = [...periods];
  for (let plan = lastPlan(now, today); plan; plan = lastPlan(now, today)) {
    now = withoutChange(now, plan);
  }
  return now;
}

/** Whether a change can be called off: only while it is to come, and the last one before others. */
export function planState(
  periods: readonly Period[],
  changeId: string,
  today: IsoDate,
): 'last' | 'followed' | 'none' {
  if (lastPlan(periods, today) === changeId) return 'last';
  const isPlanned = inForce(periods).some(
    (period) => period.changeId === changeId && period.changedOn > today,
  );
  return isPlanned ? 'followed' : 'none';
}

/** The id of the last change that is still to come. */
function lastPlan(periods: readonly Period[], today: IsoDate): string | undefined {
  const last = inForce(periods).at(-1);
  return last && last.changedOn > today ? last.changeId : undefined;
}

/**
 * What has to be stored to get from one state to the other. Update in this order, and add last: the
 * database allows no overlap, so what makes room comes first.
 */
export function stepsBetween<T extends Period>(before: readonly T[], after: readonly T[]) {
  const known = new Map(before.map((period) => [period.id, period]));
  const makesRoom = ({ id, endsOn }: T) => {
    const old = known.get(id)!.endsOn;
    return endsOn !== null && (old === null || endsOn < old);
  };
  const updates = after.filter(({ id, endsOn, replacedBy }) => {
    const old = known.get(id);
    return old && (old.endsOn !== endsOn || old.replacedBy !== replacedBy);
  });
  return {
    updates: [...updates.filter(makesRoom), ...updates.filter((period) => !makesRoom(period))],
    added: after.filter(({ id }) => !known.has(id)),
  };
}

const byFirstDay = (one: Period, other: Period) => one.startsOn.localeCompare(other.startsOn);
/** Those that cover a day, the first one first. */
export const inForce = <T extends Period>(periods: readonly T[]): T[] =>
  periods.filter((period) => !isReplaced(period)).sort(byFirstDay);
const replaced = <T extends Period>(period: T): T => ({
  ...period,
  endsOn: daysAfter(period.startsOn, -1),
});
/** The period as it was when it was added, before anything ended or replaced it. */
export const comesBack = <T extends Period>(period: T): T => ({
  ...period,
  ...{ endsOn: null, replacedBy: null },
});

/** Lets each period end on the day before the next one, and the last one without an end. */
function inRow<T extends Period>(periods: readonly T[]): T[] {
  const covering = inForce(periods);
  const endOf = new Map(
    covering.map(({ id }, index) => {
      const next = covering[index + 1];
      return [id, next ? daysAfter(next.startsOn, -1) : null];
    }),
  );
  return periods.map((period) =>
    endOf.has(period.id) ? { ...period, endsOn: endOf.get(period.id)! } : period,
  );
}
