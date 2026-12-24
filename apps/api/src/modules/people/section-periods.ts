import { randomUUID } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import type { IsoDate } from '@wbssms/shared/calendar';
import type { CalledOff } from '@wbssms/shared/decisions';
import { asc, eq, inArray } from 'drizzle-orm';
import { Clock } from '../../platform/clock.ts';
import { coversDay } from '../../platform/database/covers-day.ts';
import { Database } from '../../platform/database/database.ts';
import {
  afterJoining,
  asItCounts,
  begunChanges,
  type HrHeadSaid,
  type OnRecord,
  type PlanEvent,
  plannedChanges,
  plansToKeep,
} from '../../platform/database/joined-periods.ts';
import {
  byOwner,
  type Period,
  stepsBetween,
  withChange,
  withChangeBeforePlans,
  withoutChange,
} from '../../platform/database/periods.ts';
import { calledOffMove, sectionPeriod } from './tables.ts';

type Row = typeof sectionPeriod.$inferSelect;
export type SectionPeriodOnRecord = Period &
  Pick<Row, 'sectionId' | 'reason' | 'decisionReference' | 'decidedAt' | 'decidedBy'> & {
    calledOff: (CalledOff & { id: string; recordedBy: string | null; recordedAt: Date }) | null;
  };

/**
 * Which Section each person belonged to, and when. The database refuses two periods of the same
 * person on the same day.
 */
@Injectable()
export class SectionPeriods {
  constructor(
    @Inject(Database) private readonly database: Database,
    @Inject(Clock) private readonly clock: Clock,
  ) {}

  /**
   * Begins the first period of a person. Call it in the transaction that records them. It lasts until
   * a move that is planned already, if there is one.
   */
  async begin(personId: string, sectionId: string, startsOn: IsoDate): Promise<void> {
    const before = await this.of(personId);
    const first = newPeriod({
      ...{ sectionId, startsOn, reason: null, decisionReference: null },
      ...{ decidedAt: null, decidedBy: null },
    });
    await this.#save(personId, before, withChangeBeforePlans(before, [first], this.clock.today()));
  }

  /** All periods of a person, the first one first. */
  async of(personId: string): Promise<SectionPeriodOnRecord[]> {
    return (await this.ofAll([personId])).get(personId)!;
  }

  /** The same of several people, by their ids. */
  async ofAll(personIds: readonly string[]): Promise<Map<string, SectionPeriodOnRecord[]>> {
    const found = await this.database.connection
      .select({ period: sectionPeriod, calledOff: calledOffMove })
      .from(sectionPeriod)
      .leftJoin(calledOffMove, eq(calledOffMove.sectionPeriodId, sectionPeriod.id))
      .where(inArray(sectionPeriod.personId, [...personIds]))
      .orderBy(asc(sectionPeriod.startsOn));
    const periods = found.map(({ period, calledOff }) => ({
      ...period,
      ...{ changeId: period.id, changedOn: period.startsOn },
      calledOff: calledOff && {
        id: calledOff.id,
        reason: calledOff.reason,
        decisionReference: calledOff.decisionReference,
        recordedBy: calledOff.recordedBy,
        recordedAt: calledOff.recordedAt,
      },
    }));
    return byOwner(personIds, periods, ({ personId }) => personId);
  }

  /**
   * Gives the person another Section from a day on, in place of whatever was on record. Gives the id
   * of the period.
   */
  async move(personId: string, to: NewPeriod): Promise<string> {
    const before = await this.of(personId);
    const period = newPeriod(to);
    await this.#save(personId, before, withChange(before, [period], this.clock.today()));
    return period.id;
  }

  /** Takes back a move that is still to come. The one before it goes on. */
  async callOff(
    personId: string,
    periodId: string,
    said: { id: string; reason: string; decisionReference: string | null; recordedBy: string },
  ): Promise<void> {
    const before = await this.of(personId);
    await this.#save(personId, before, withoutChange(before, periodId));
    await this.database.connection.insert(calledOffMove).values({
      ...said,
      sectionPeriodId: periodId,
      recordedAt: this.clock.now(),
    });
  }

  /** Stores the state that a calculation has led to. */
  async #save(
    personId: string,
    before: readonly SectionPeriodOnRecord[],
    after: readonly SectionPeriodOnRecord[],
  ): Promise<void> {
    const { updates, added } = stepsBetween(before, after);
    for (const { id, endsOn, replacedBy } of updates) {
      await this.database.connection
        .update(sectionPeriod)
        .set({ endsOn, replacedBy })
        .where(eq(sectionPeriod.id, id));
    }
    if (added.length === 0) return;
    await this.database.connection
      .insert(sectionPeriod)
      .values(added.map((period) => ({ ...period, personId })));
  }

  /**
   * What two records of one person say together. The Sections of `holding`, which is one of the two,
   * hold from their first day on, and those of the other before.
   */
  async joined(one: string, other: string, holding: string, said: HrHeadSaid) {
    const today = this.clock.today();
    const second = holding === one ? other : one;
    const before = { holding: await this.of(holding), other: await this.of(second) };
    const counting = {
      holding: this.#counting(before.holding, said),
      other: this.#counting(before.other, said),
    };
    const plansOf = plansToKeep(
      counting.holding,
      counting.other,
      today,
      ({ decidedAt }) => decidedAt,
    );
    return { second, before, after: afterJoining({ ...counting, plansOf }, today) };
  }

  /** The periods as they count, by what an HR Head has said. */
  #counting(periods: readonly SectionPeriodOnRecord[], said: HrHeadSaid): SectionPeriodOnRecord[] {
    const events = periods.flatMap(({ changeId, decidedAt, calledOff }): PlanEvent[] => [
      ...(decidedAt ? [{ changeId, at: decidedAt }] : []),
      ...(calledOff ? [{ changeId, at: calledOff.recordedAt, calledOffBy: calledOff.id }] : []),
    ]);
    const asNew = (period: SectionPeriodOnRecord) => {
      const id = randomUUID();
      return { ...period, id, changeId: id, calledOff: null };
    };
    return asItCounts(periods, said, events, asNew, this.clock.today());
  }

  /** What was recorded about the Sections of each, and the ids of the changes that have begun. */
  async recorded(personIds: readonly string[]): Promise<Map<string, OnRecord>> {
    const periods = await this.ofAll(personIds);
    return new Map(personIds.map((id) => [id, this.#recordedOf(id, periods.get(id)!)]));
  }

  #recordedOf(personId: string, periods: readonly SectionPeriodOnRecord[]): OnRecord {
    const today = this.clock.today();
    const recorded = periods.flatMap(({ id, startsOn, decidedAt, decidedBy, calledOff }) => {
      const isPlan = startsOn > today;
      return [
        ...(decidedAt ? [{ id, personId, recordedBy: decidedBy, isPlan }] : []),
        ...(calledOff
          ? [{ id: calledOff.id, personId, recordedBy: calledOff.recordedBy, isPlan }]
          : []),
      ];
    });
    return {
      begun: begunChanges(periods, today),
      planned: plannedChanges(periods, today),
      recorded,
    };
  }

  /** Gives them to one of the two. Call it in the transaction of the merge. */
  async join(from: string, to: string, holding: string, said: HrHeadSaid): Promise<void> {
    const { second, before, after } = await this.joined(from, to, holding, said);
    await this.#save(holding, before.holding, after.holding);
    await this.#save(second, before.other, after.other);
    await this.database.connection
      .update(sectionPeriod)
      .set({ personId: to })
      .where(eq(sectionPeriod.personId, from));
  }
}

type NewPeriod = Pick<
  Row,
  'sectionId' | 'startsOn' | 'reason' | 'decisionReference' | 'decidedAt' | 'decidedBy'
>;

function newPeriod(to: NewPeriod): SectionPeriodOnRecord {
  const id = randomUUID();
  return {
    ...to,
    ...{ id, changeId: id, changedOn: to.startsOn, endsOn: null, replacedBy: null },
    calledOff: null,
  };
}

/** For a join: the period that covers this day. A person has at most one. */
export const covers = (day: IsoDate, period: Parameters<typeof coversDay>[0] = sectionPeriod) =>
  coversDay(period, day);
