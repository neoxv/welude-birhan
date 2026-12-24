import { randomUUID } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import { daysAfter, type IsoDate } from '@wbssms/shared/calendar';
import type { Category, Status } from '@wbssms/shared/standing';
import { and, asc, eq, inArray, isNull, sql } from 'drizzle-orm';
import { Clock } from '../../platform/clock.ts';
import { Database } from '../../platform/database/database.ts';
import {
  byOwner,
  isReplaced,
  type Period,
  placeFor,
  stepsBetween,
  withChange,
  withChangeBeforePlans,
  withoutChange,
} from '../../platform/database/periods.ts';
import { categoryPeriod, decision, form, statusPeriod } from './tables.ts';

interface OnRecord extends Period {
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

/** A Status until the day before the next one, or until something else changes it. */
export interface NewStatus {
  status: Status;
  startsOn: IsoDate;
  probationEndsOn?: IsoDate | null;
}
export type NewStatuses = readonly [NewStatus, ...NewStatus[]];

/**
 * Whether the person became a Candidate by turning 18. No paper says so, and it holds only for someone
 * who was still a Member then.
 */
export const isByAge = ({
  category,
  formId,
  decisionId,
}: Pick<CategoryPeriod, 'category' | 'formId' | 'decisionId'>): boolean =>
  category === 'candidate' && !formId && !decisionId;

/** The same in a query of `category_period`. */
export const areByAge = and(
  eq(categoryPeriod.category, 'candidate'),
  isNull(categoryPeriod.formId),
  isNull(categoryPeriod.decisionId),
)!;

/** Whether the person turned 18 as a Member after this day, on which they had left as it turns out. */
export const isTakenBackBy = (period: CategoryPeriod, leftOn: IsoDate): boolean =>
  isByAge(period) && !isReplaced(period) && period.startsOn > leftOn;

/** What led to a period. A decision counts from the first day of what it says. */
export type Source = { formId: string; filedOn: IsoDate } | { decisionId: string };

/**
 * Which Category and Status a Membership has, and when. The database refuses two of a kind on the
 * same day. Call these in the transaction that records why.
 */
@Injectable()
export class Periods {
  constructor(
    @Inject(Database) private readonly database: Database,
    @Inject(Clock) private readonly clock: Clock,
  ) {}

  /** All Categories on record, the first one first. Without what a correction set aside. */
  async categories(membershipId: string): Promise<CategoryPeriod[]> {
    return (await this.categoriesOf([membershipId])).get(membershipId)!;
  }

  /** The same of several Memberships, by their ids. */
  async categoriesOf(membershipIds: readonly string[]): Promise<Map<string, CategoryPeriod[]>> {
    const found = await this.database.connection
      .select({ period: categoryPeriod, ...days })
      .from(categoryPeriod)
      .leftJoin(form, eq(form.id, categoryPeriod.formId))
      .leftJoin(decision, eq(decision.id, categoryPeriod.decisionId))
      .where(
        and(
          inArray(categoryPeriod.membershipId, [...membershipIds]),
          isNull(categoryPeriod.correctedIn),
        ),
      )
      .orderBy(asc(categoryPeriod.startsOn));
    return byOwner(membershipIds, found.map(onRecord), ({ membershipId }) => membershipId);
  }

  /** All Statuses on record, the first one first. */
  async statuses(membershipId: string): Promise<StatusPeriod[]> {
    return (await this.statusesOf([membershipId])).get(membershipId)!;
  }

  /** The same of several Memberships, by their ids. */
  async statusesOf(membershipIds: readonly string[]): Promise<Map<string, StatusPeriod[]>> {
    const found = await this.database.connection
      .select({ period: statusPeriod, ...days })
      .from(statusPeriod)
      .leftJoin(form, eq(form.id, statusPeriod.formId))
      .leftJoin(decision, eq(decision.id, statusPeriod.decisionId))
      .where(
        and(
          inArray(statusPeriod.membershipId, [...membershipIds]),
          isNull(statusPeriod.correctedIn),
        ),
      )
      .orderBy(asc(statusPeriod.startsOn));
    return byOwner(membershipIds, found.map(onRecord), ({ membershipId }) => membershipId);
  }

  /** Gives the Membership a Category from this day on. It may also come by age, without any paper. */
  async setCategory(
    membershipId: string,
    category: { category: Category; startsOn: IsoDate },
    source: Source | 'age',
  ): Promise<void> {
    const before = await this.categories(membershipId);
    const change: [CategoryPeriod] = [{ ...category, ...newPeriod(source, category.startsOn) }];
    const today = this.clock.today();
    await this.saveCategories(
      membershipId,
      before,
      source !== 'age' && 'decisionId' in source
        ? withChange(before, change, today)
        : withChangeBeforePlans(before, change, today),
    );
  }

  /**
   * Takes back that someone turned 18 as a Member after this day, because the decision says that they
   * had left the school by then. The change stays on record as one that this decision replaced.
   */
  async undoComingOfAge(membershipId: string, after: IsoDate, decisionId: string): Promise<void> {
    const before = await this.categories(membershipId);
    const change = before.find((period) => isTakenBackBy(period, after));
    if (!change) return;
    await this.saveCategories(
      membershipId,
      before,
      withoutChange(before, change.changeId).map((period) =>
        period.id === change.id ? { ...period, replacedBy: decisionId } : period,
      ),
    );
  }

  /**
   * Takes back that someone turned 18, because their birth date was wrong. The change stays on record
   * as one that nothing replaced. Gives the Category that they have again.
   */
  async takeBackComingOfAge(membershipId: string): Promise<CategoryPeriod> {
    const before = await this.categories(membershipId);
    const change = before.find((period) => isByAge(period) && !isReplaced(period))!;
    const after = withoutChange(before, change.changeId);
    await this.saveCategories(membershipId, before, after);
    const today = this.clock.today();
    return placeFor(after, today, today).present!;
  }

  /**
   * Gives the Membership one Status or several that follow each other. So there is a Status on every
   * day, and no job has to end one. A decision takes the place of what is planned for later days, and
   * a Form does not.
   */
  async setStatuses(membershipId: string, statuses: NewStatuses, source: Source): Promise<void> {
    const before = await this.statuses(membershipId);
    const change = statusPeriods(statuses, source);
    const today = this.clock.today();
    await this.saveStatuses(
      membershipId,
      before,
      'formId' in source
        ? withChangeBeforePlans(before, change, today, endsWithoutForm)
        : withChange(before, change, today),
    );
  }

  /** Keeps what these periods said, but as something that a correction showed never to have been so. */
  async setAside(periods: readonly { id: string }[], correctionId: string): Promise<void> {
    if (periods.length === 0) return;
    const ids = periods.map(({ id }) => id);
    for (const table of [categoryPeriod, statusPeriod]) {
      await this.database.connection
        .update(table)
        .set({ endsOn: sql`${table.startsOn} - 1`, correctedIn: correctionId })
        .where(inArray(table.id, ids));
    }
  }

  /** Stores the state that a calculation has led to. */
  async saveCategories(
    membershipId: string,
    before: readonly CategoryPeriod[],
    after: readonly CategoryPeriod[],
  ): Promise<void> {
    const { updates, added } = stepsBetween(before, after);
    for (const { id, endsOn, replacedBy } of updates) {
      await this.database.connection
        .update(categoryPeriod)
        .set({ endsOn, replacedBy })
        .where(eq(categoryPeriod.id, id));
    }
    if (added.length === 0) return;
    await this.database.connection
      .insert(categoryPeriod)
      .values(added.map((period) => ({ ...period, membershipId })));
  }

  /** Stores the state that a calculation has led to. */
  async saveStatuses(
    membershipId: string,
    before: readonly StatusPeriod[],
    after: readonly StatusPeriod[],
  ): Promise<void> {
    const { updates, added } = stepsBetween(before, after);
    for (const { id, endsOn, replacedBy } of updates) {
      await this.database.connection
        .update(statusPeriod)
        .set({ endsOn, replacedBy })
        .where(eq(statusPeriod.id, id));
    }
    if (added.length === 0) return;
    await this.database.connection
      .insert(statusPeriod)
      .values(added.map((period) => ({ ...period, membershipId })));
  }
}

/** The periods that these Statuses would be, for a calculation. */
export function statusPeriods(
  statuses: NewStatuses,
  source: Source,
): [StatusPeriod, ...StatusPeriod[]] {
  const [{ startsOn: from }] = statuses;
  return statuses.map(({ status, startsOn, probationEndsOn = null }) => ({
    ...newPeriod(source, from),
    ...{ status, startsOn, probationEndsOn },
  })) as [StatusPeriod, ...StatusPeriod[]];
}

/** A planned Probation of a Candidate has no end. Once they filed the Permanent Form, it has one. */
function endsWithoutForm(plan: [StatusPeriod, ...StatusPeriod[]]): typeof plan {
  const [first, ...rest] = plan;
  if (rest.length > 0 || !first.probationEndsOn) return plan;
  const startsOn = daysAfter(first.probationEndsOn, 1);
  return [first, { ...first, id: randomUUID(), status: 'active', startsOn, probationEndsOn: null }];
}

/** A period that a change adds, for a calculation. */
export function newPeriod(source: Source | 'age', startsOn: IsoDate) {
  const period = { id: randomUUID(), startsOn, endsOn: null, replacedBy: null };
  if (source === 'age') {
    return { ...period, changeId: period.id, changedOn: startsOn, formId: null, decisionId: null };
  }
  const isForm = 'formId' in source;
  return {
    ...period,
    changeId: isForm ? source.formId : source.decisionId,
    changedOn: isForm ? source.filedOn : startsOn,
    formId: isForm ? source.formId : null,
    decisionId: isForm ? null : source.decisionId,
  };
}

const days = { filedOn: form.filedOn, decidedFor: decision.startsOn };

const onRecord = <T extends Omit<OnRecord, 'changeId' | 'changedOn'>>({
  period,
  filedOn,
  decidedFor,
}: {
  period: T;
  filedOn: IsoDate | null;
  decidedFor: IsoDate | null;
}) => ({
  ...period,
  changeId: period.decisionId ?? period.formId ?? period.id,
  changedOn: decidedFor ?? filedOn ?? period.startsOn,
});
