import { randomUUID } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { HttpStatus } from '@nestjs/common';
import { daysAfter, type IsoDate, type RecordedDate, turns18 } from '@wbssms/shared/calendar';
import type { StatusDecision } from '@wbssms/shared/decisions';
import type { Category } from '@wbssms/shared/standing';
import { ApiError } from '../../platform/api-error.ts';
import {
  comesBack,
  inForce,
  placeFor,
  plansApart,
  withChange,
  withoutChange,
  withPlans,
} from '../../platform/database/periods.ts';
import {
  brokenSpecialRegular,
  momentOf,
  objectionToSpecialRegular,
  objectionToStatus,
  statusesDecided,
  withoutBrokenPlans,
} from './decision-rules.ts';
import {
  categoryFrom,
  objectionTo,
  statusesAfterPermanentForm,
  statusesFrom,
} from './form-rules.ts';
import type { FormToFile } from './memberships.ts';
import {
  type CategoryPeriod,
  isByAge,
  newPeriod,
  type NewStatus,
  type NewStatuses,
  type Source,
  type StatusPeriod,
  statusPeriods,
} from './periods.ts';
import type { decision } from './tables.ts';

/*
 * How a Membership came to be what it is, as steps that follow each other: Forms, decisions, and
 * turning 18. A correction changes a step, and then goes through all of them once more by the rules
 * for Forms and decisions. What comes out as before keeps its periods, so that nothing changes but
 * what was wrong and what followed from it.
 */

type What =
  | { form: FormToFile }
  | { decided: Pick<typeof decision.$inferSelect, 'status' | 'category' | 'endsOn'> }
  | 'age'
  /** From before the rules were in the system. It stays as it is. */
  | 'unknown';

export interface Step {
  /** Of the Form or the decision, or of the period that began by itself. */
  id: string;
  on: IsoDate;
  recordedAt: Date;
  what: What;
  categories: readonly CategoryPeriod[];
  statuses: readonly StatusPeriod[];
  /** Whether a correction made it what it is, so that its periods have to be found out again. */
  isCorrected?: boolean;
  /**
   * Whether a Membership began with it that was joined with an older one, and was declared right. The
   * older one counts until the day before, and nothing of it goes on.
   */
  beginsAnew?: boolean;
  /** The Form that was on record in its place, if a correction made it another one. */
  wrongForm?: FormToFile;
}

export interface OnRecord {
  categories: readonly CategoryPeriod[];
  statuses: readonly StatusPeriod[];
}

export const isForm = (step: Step): step is Step & { what: { form: FormToFile } } =>
  typeof step.what === 'object' && 'form' in step.what;
export const isPermanent = (step: Step): boolean =>
  isForm(step) && step.what.form.type === 'permanent';
/** Whether the Category changed with it, other than by turning 18. */
export const changesCategory = (step: Step): boolean =>
  isForm(step) ||
  (typeof step.what === 'object' && 'decided' in step.what && step.what.decided.category !== null);

/** The steps of the Membership that counts today: of the last one, if several were joined. */
export const ofLastMembership = <T extends Step>(steps: readonly T[]): T[] =>
  steps.slice(
    Math.max(
      steps.findLastIndex(({ beginsAnew }) => beginsAnew),
      0,
    ),
  );

/**
 * The steps that have begun and led to what is so, and the changes that are still to come. With the
 * days on which Memberships began that were joined with this one.
 */
export function stepsIn(
  { categories, statuses }: OnRecord,
  forms: ReadonlyMap<string, { form: FormToFile; recordedAt: Date }>,
  decisions: ReadonlyMap<string, typeof decision.$inferSelect>,
  beginnings: ReadonlySet<IsoDate>,
  today: IsoDate,
) {
  const ofCategory = plansApart(categories, today);
  const ofStatus = plansApart(statuses, today);
  const having = [...inForce(ofCategory.now), ...inForce(ofStatus.now)];
  const first = new Map(having.map((period) => [period.changeId, period]));
  const steps = [...first.values()].map(({ changeId: id, changedOn: on }): Step => {
    const form = forms.get(id);
    const decided = decisions.get(id);
    const of = <T extends CategoryPeriod | StatusPeriod>(periods: T[]) =>
      periods.filter(({ changeId }) => changeId === id).map(comesBack);
    const own = of(ofCategory.now);
    const byAge = own.some(isByAge);
    return {
      ...{ id, on, categories: own, statuses: of(ofStatus.now) },
      recordedAt: form?.recordedAt ?? decided?.recordedAt ?? new Date(0),
      what: form ? { form: form.form } : decided ? { decided } : byAge ? 'age' : 'unknown',
    };
  });
  const ordered = inOrder(steps);
  return {
    steps: ordered.map((step, index) =>
      isForm(step) &&
      beginnings.has(step.on) &&
      index > 0 &&
      !followsFrom(ordered.slice(0, index), step)
        ? { ...step, beginsAnew: true }
        : step,
    ),
    plans: { categories: ofCategory.plans, statuses: ofStatus.plans },
  };
}
export type Plans = ReturnType<typeof stepsIn>['plans'];

/**
 * Whether a Form can have been filed by someone who was a Member through these steps. If not, another
 * Membership began with it. One that agreed with this one may have begun on the same day.
 */
function followsFrom(steps: readonly Step[], form: Step): boolean {
  const category = steps.flatMap(({ categories }) => categories).at(-1)?.category;
  const status = steps
    .flatMap(({ statuses }) => statuses)
    .findLast(({ startsOn }) => startsOn < form.on)?.status;
  return (
    (category === 'child' || category === 'candidate') &&
    status !== 'terminated' &&
    isPermanent(form) &&
    // It changes no Status but Probation, while a first Form always leads to one.
    (status === 'probation') === form.statuses.length > 0
  );
}

/** Of one day, the one that was recorded first comes first, and a Form before a decision about it. */
export const inOrder = (steps: readonly Step[]): Step[] => {
  const rank = (step: Step) => (isForm(step) ? 0 : typeof step.what === 'object' ? 2 : 1);
  return [...steps].sort(
    (one, other) =>
      one.on.localeCompare(other.on) ||
      one.recordedAt.getTime() - other.recordedAt.getTime() ||
      rank(one) - rank(other),
  );
};

/**
 * With the steps of turning 18 before a day, for whoever joined as a Child, if it is known when that
 * was and they were Members.
 */
export function withComingOfAge(
  steps: readonly Step[],
  birthDate: RecordedDate,
  before: IsoDate,
): Step[] {
  const last = ofLastMembership(steps);
  const earlier = steps.slice(0, steps.length - last.length);
  const [first, ...later] = last;
  if (!first) return [];
  return [
    ...withComingOfAge(earlier, birthDate, first.on),
    first,
    ...comingOfAgeAfter(first, later, birthDate, before),
  ];
}

function comingOfAgeAfter(
  first: Step,
  later: readonly Step[],
  birthDate: RecordedDate,
  before: IsoDate,
): readonly Step[] {
  const others = later.filter(({ what }) => what !== 'age');
  if (!isForm(first) || first.what.form.type !== 'child') return others;
  if (later.length > others.length || birthDate.precision !== 'day') return later;
  const on = turns18(birthDate).latest;
  const until = others.find(changesCategory)?.on ?? before;
  if (on <= first.on || on >= until) return later;
  const age: Step = {
    ...{ id: randomUUID(), on, recordedAt: new Date(0), what: 'age' },
    ...{ categories: [], statuses: [], isCorrected: true },
  };
  return [...later, age];
}

/** What follows from a step on that day by the rules, and why it is not possible if it is not. */
interface Following {
  categories: { category: Category; startsOn: IsoDate }[];
  statuses: NewStatuses | undefined;
  objection: ApiError | undefined;
}

function following(
  { what, on, beginsAnew }: Step,
  { categories, statuses }: OnRecord,
  birthDate: RecordedDate | null,
  today: IsoDate,
): Following {
  const nothing: Following = { categories: [], statuses: undefined, objection: undefined };
  if (what === 'unknown') return nothing;
  const category = placeFor(categories, on, today).present?.category ?? null;
  const present = placeFor(statuses, on, today).present;
  const to = (next: Category) => [{ category: next, startsOn: on }];
  if (what === 'age') {
    const comes = category === 'child' && present?.status !== 'terminated';
    return { ...nothing, categories: comes ? to('candidate') : [] };
  }
  if ('form' in what) {
    const { form } = what;
    const isFirst = !present || beginsAnew;
    const standing = isFirst
      ? { category: null, status: null }
      : { category, status: present.status };
    return {
      categories: to(categoryFrom[form.type]),
      statuses: isFirst
        ? statusesFrom(form, on)
        : form.type === 'permanent'
          ? statusesAfterPermanentForm(form, present, on)
          : undefined,
      objection: objectionTo(form.type, { birthDate, isLearner: true, ...standing }, on),
    };
  }
  const { status, endsOn } = what.decided;
  const moment = momentOf(statuses, categories, on, today);
  if (!status) {
    const objection = objectionToSpecialRegular(moment);
    return { ...nothing, categories: to('special_regular'), objection };
  }
  const decided = { kind: 'status', status, startsOn: on, endsOn } as StatusDecision;
  return {
    ...nothing,
    statuses: statusesDecided(decided, category!),
    objection: objectionToStatus(status, moment),
  };
}

/** The periods that follow from a step now. */
function periodsFrom(step: Step, { categories, statuses }: Following) {
  const { id, on, what } = step;
  const source: Source | 'age' =
    what === 'age' ? 'age' : isForm(step) ? { formId: id, filedOn: on } : { decisionId: id };
  return {
    categories: categories.map((next) => ({ ...newPeriod(source, on), ...next })),
    statuses: statuses && source !== 'age' ? statusPeriods(asOnPaper(step, statuses), source) : [],
  };
}

/**
 * The end of a Probation that a paper told stays, although the rules would lead to another. A paper
 * told it if it is not the one that followed from the Form as it was on record.
 */
function asOnPaper({ what, statuses, wrongForm }: Step, found: NewStatuses): NewStatuses {
  const [{ status, startsOn }, next] = found;
  const [old] = statuses;
  if (typeof what !== 'object' || !('form' in what) || !old?.probationEndsOn) return found;
  const [meant] = statusesFrom(wrongForm ?? what.form, old.startsOn);
  const told = old.probationEndsOn;
  if (status !== 'probation' || told === meant.probationEndsOn || told < startsOn) return found;
  const after: NewStatus[] = next ? [{ ...next, startsOn: daysAfter(told, 1) }] : [];
  return [{ status, startsOn, probationEndsOn: told }, ...after];
}

/**
 * Goes through the steps, and gives the periods to which they lead. With `before`, the steps as they
 * were, it keeps the periods of each step from which the same follows as then. Gives why the first
 * step is not possible that was possible then, or that was corrected.
 */
function goThrough(
  steps: readonly Step[],
  birthDate: RecordedDate | null,
  today: IsoDate,
  before?: ReadonlyMap<string, Following>,
) {
  let now: { categories: CategoryPeriod[]; statuses: StatusPeriod[] } = {
    ...{ categories: [], statuses: [] },
  };
  const found = new Map<string, Following>();
  for (const step of steps) {
    const next = following(step, now, birthDate, today);
    const then = before?.get(step.id);
    found.set(step.id, next);
    if (before && next.objection && !then?.objection) {
      throw step.isCorrected ? next.objection : laterRests();
    }
    const isSame =
      !step.isCorrected &&
      (!before ||
        isDeepStrictEqual([next.categories, next.statuses], [then?.categories, then?.statuses]));
    const { categories, statuses } = isSame ? step : periodsFrom(step, next);
    now = {
      categories: withThese(now.categories, categories, today),
      statuses: withThese(now.statuses, statuses, today),
    };
  }
  return { now, found };
}

const withThese = <T extends CategoryPeriod | StatusPeriod>(
  now: T[],
  added: readonly T[],
  today: IsoDate,
): T[] => {
  const [first, ...rest] = added;
  return first ? withChange(now, [first, ...rest], today) : now;
};

export const laterRests = () =>
  new ApiError(
    HttpStatus.CONFLICT,
    'membership.later_rests',
    'Something that was recorded for a later day would not be possible any more',
  );

/**
 * What is on record after a correction: the periods to store, those to set aside, and the decisions
 * still to come that cannot follow any more. Refuses if something that has begun cannot follow.
 */
export function afterCorrection(
  onRecord: OnRecord,
  /** The first of the corrected steps is the Form with which they joined, whatever the days say. */
  { old, corrected, plans }: { old: readonly Step[]; corrected: readonly Step[]; plans: Plans },
  birthDate: RecordedDate | null,
  today: IsoDate,
) {
  const steps = inOrder(corrected);
  if (steps[0] !== corrected[0]) throw laterRests();
  const { found } = goThrough(old, birthDate, today);
  const { now } = goThrough(steps, birthDate, today, found);

  const all = {
    categories: withPlans(now.categories, plans.categories, today),
    statuses: withPlans(now.statuses, plans.statuses, today),
  };
  const possible = withoutBrokenPlans(all.statuses, all.categories, today);
  const special = brokenSpecialRegular(possible.periods, all.categories, today);
  const categories = special ? withoutChange(all.categories, special) : all.categories;

  const kept = new Set([...categories, ...possible.periods].map(({ id }) => id));
  const counting = new Set(
    [...old.flatMap((step) => [...step.categories, ...step.statuses])].map(({ id }) => id),
  );
  const isGone = ({ id }: { id: string }) => counting.has(id) && !kept.has(id);
  const others = <T extends { id: string }>(periods: readonly T[]) =>
    periods.filter(({ id }) => !kept.has(id) && !counting.has(id));
  return {
    gone: [...onRecord.categories, ...onRecord.statuses].filter(isGone),
    before: {
      categories: onRecord.categories.filter((period) => !isGone(period)),
      statuses: onRecord.statuses.filter((period) => !isGone(period)),
    },
    after: {
      categories: [...others(onRecord.categories), ...categories],
      statuses: [...others(onRecord.statuses), ...possible.periods],
    },
    calledOff: [...possible.impossible, ...(special ? [special] : [])],
  };
}
