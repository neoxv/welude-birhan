import { daysAfter, type IsoDate } from '@wbssms/shared/calendar';
import {
  inForce,
  isReplaced,
  type Period,
  plansApart,
  withoutChange,
  withoutPlans,
  withPlans,
} from './periods.ts';

/*
 * What becomes of dated periods, such as the Statuses of a Member, when two records of one person are
 * joined. On the days on which both have one, those of one record hold, and the other record tells
 * what was so before. Nothing is decided anew, so nobody gets a standing that was never recorded.
 */

/** Something that a user recorded about one of the two: a decision, a move, or that one is called off. */
export interface Recorded {
  id: string;
  personId: string;
  /** The account. Null if nobody knows. */
  recordedBy: string | null;
  /** Whether it is about a day that is still to come, so that not everyone may know of it. */
  isPlan: boolean;
}

/** What the two records say, for deciding whether an HR Head has to agree. */
export interface OnRecord {
  /** The ids of the changes that have begun and led to what is so. */
  begun: string[];
  /** Those of the changes that are to take effect later. */
  planned: string[];
  recorded: Recorded[];
}

/** What an HR Head has said about the two, as far as a merge depends on it. */
export interface HrHeadSaid {
  /** Whose Category and Status are right, if the two do not agree and it was said. */
  rightId: string | null;
  /** The ids of all changes that they had looked at. */
  seen: ReadonlySet<string>;
  /** Those among them that were to take effect later. */
  planned: ReadonlySet<string>;
  /**
   * The ids of what is planned, or was called off, by someone who may be the other of the two, after
   * the HR Head had looked at them. It does not count.
   */
  notCounting: ReadonlySet<string>;
}
export const NOTHING_SAID: HrHeadSaid = {
  ...{ rightId: null, seen: new Set(), planned: new Set(), notCounting: new Set() },
};

/** A plan and when it was recorded, or called off. `by` is the id of what called it off. */
export interface PlanEvent {
  changeId: string;
  at: Date;
  calledOffBy?: string;
  /** If it was called off because of another change, the id of that one. */
  becauseOf?: string | null;
}

/**
 * The periods as they would be if what does not count had never been recorded: what the HR Head saw
 * was planned, and after it, in their order, the other changes since. A plan that was called off and
 * is planned after all is recorded once more, under the id that `asNew` gives it.
 */
export function asItCounts<T extends Period>(
  periods: readonly T[],
  { seen, planned, notCounting }: HrHeadSaid,
  events: readonly PlanEvent[],
  asNew: (period: T) => T,
  today: IsoDate,
): T[] {
  if (notCounting.size === 0) return [...periods];
  const isBack = new Set(
    events
      .filter(({ calledOffBy }) => calledOffBy && notCounting.has(calledOffBy))
      .map(({ changeId }) => changeId),
  );
  const since = events
    .filter(({ changeId, calledOffBy }) => !seen.has(calledOffBy ?? changeId))
    .filter(
      ({ changeId, calledOffBy, becauseOf }) =>
        !notCounting.has(changeId) &&
        !(calledOffBy && notCounting.has(calledOffBy)) &&
        // What followed from one of them is settled anew once the records are joined.
        !(becauseOf && (notCounting.has(becauseOf) || isBack.has(becauseOf))),
    )
    .sort((one, other) => one.at.getTime() - other.at.getTime());
  const wasCalledOff = new Set(
    events.filter(({ calledOffBy }) => calledOffBy).map(({ changeId }) => changeId),
  );
  const staysOff = new Set(
    since.filter(({ calledOffBy }) => calledOffBy).map(({ changeId }) => changeId),
  );

  const add = (now: T[], id: string): T[] => {
    const plan = periods
      .filter(({ changeId, changedOn }) => changeId === id && changedOn > today)
      .sort((one, other) => one.startsOn.localeCompare(other.startsOn))
      .map((period) => ({ ...period, endsOn: null, replacedBy: null }))
      .map((period) => (wasCalledOff.has(id) && !staysOff.has(id) ? asNew(period) : period));
    const [first, ...rest] = plan;
    if (!first) return now;
    const ids = new Set(plan.map((period) => period.id));
    return withPlans(
      now.filter((period) => !ids.has(period.id)),
      [[first, ...rest]],
      today,
    );
  };
  const agreedTo = [...periods]
    .sort((one, other) => one.changedOn.localeCompare(other.changedOn))
    .map(({ changeId }) => changeId)
    .filter((id) => planned.has(id));
  return since.reduce<T[]>(
    (now, { changeId, calledOffBy }) =>
      calledOffBy ? withoutChange(now, changeId) : add(now, changeId),
    [...new Set(agreedTo)].reduce(add, withoutPlans(periods, today)),
  );
}

/** The ids of the changes that are to take effect later. */
export const plannedChanges = (periods: readonly Period[], today: IsoDate): string[] => [
  ...new Set(
    inForce(periods)
      .filter(({ changedOn }) => changedOn > today)
      .map(({ changeId }) => changeId),
  ),
];

/** The ids of the changes that led to what was so until today. */
export const begunChanges = (periods: readonly Period[], today: IsoDate): string[] => [
  ...new Set(inForce(withoutPlans(periods, today)).map(({ changeId }) => changeId)),
];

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
