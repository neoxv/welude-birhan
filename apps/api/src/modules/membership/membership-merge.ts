import { randomUUID } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import type { MergePeriod } from '@wbssms/shared/merging';
import { and, eq, inArray, isNull, or } from 'drizzle-orm';
import { Clock } from '../../platform/clock.ts';
import { Database } from '../../platform/database/database.ts';
import {
  afterJoining,
  agree,
  asItCounts,
  begunChanges,
  covering,
  type HrHeadSaid,
  joined,
  NOTHING_SAID,
  type PlanEvent,
  plannedChanges,
  plansToKeep,
  type Recorded,
} from '../../platform/database/joined-periods.ts';
import { byOwner, type Period, withoutPlans } from '../../platform/database/periods.ts';
import { regularTime, withoutBrokenPlans } from './decision-rules.ts';
import { type CategoryPeriod, Periods, type StatusPeriod } from './periods.ts';
import { Plans } from './plans.ts';
import {
  calledOff,
  categoryPeriod,
  correction,
  decision,
  form,
  membership,
  statusPeriod,
} from './tables.ts';

interface Timeline {
  categories: CategoryPeriod[];
  statuses: StatusPeriod[];
}
type CallingOff = Omit<typeof calledOff.$inferSelect, 'reason' | 'decisionReference'> & {
  membershipId: string;
};
/** The Membership of one of the two, with the periods that count. */
interface Side extends Timeline {
  row: typeof membership.$inferSelect;
  /** All that is on record, also what does not count. */
  stored: Timeline;
  /** Plans that were called off and count all the same, to be recorded once more. */
  again: (typeof decision.$inferInsert)[];
}

/**
 * What a merge does with Memberships. If both records have one, the one that began first goes on with
 * its number, and everything that was recorded for the other is recorded for it. The number and the
 * paper ID of the other stay on record, and still find the person.
 *
 * On the days on which both had a Category and a Status, these must agree. If they do not, only an
 * HR Head can say which one is right, for that is a change of a Category or a Status like any other.
 */
@Injectable()
export class MembershipMerge {
  constructor(
    @Inject(Database) private readonly database: Database,
    @Inject(Clock) private readonly clock: Clock,
    @Inject(Periods) private readonly periods: Periods,
    @Inject(Plans) private readonly plans: Plans,
  ) {}

  /**
   * What an HR Head has to know before each of these pairs is joined, and may have to decide. In the
   * order of the pairs, of which there can be hundreds after an import.
   */
  async questions(pairs: readonly (readonly [string, string])[]) {
    const sides = new Map(
      (await this.#sidesOf([...new Set(pairs.flat())])).map((side) => [side.row.personId, side]),
    );
    const ids = [...sides.values()].map(({ row }) => row.id);
    const decisions = byOwner(ids, await this.#decisionsOf(...ids), (made) => made.membershipId);
    const callingsOff = byOwner(ids, await this.#callingsOff(...ids), (off) => off.membershipId);
    const corrections = byOwner(ids, await this.#correctionsOf(ids), (one) => one.membershipId);
    return pairs.map((pair) =>
      this.#questionAbout(
        pair.flatMap((id) => sides.get(id) ?? []),
        { decisions, callingsOff, corrections },
      ),
    );
  }

  #questionAbout(
    sides: Side[],
    of: {
      decisions: ReadonlyMap<string, (typeof decision.$inferSelect)[]>;
      callingsOff: ReadonlyMap<string, CallingOff[]>;
      corrections: ReadonlyMap<string, { id: string; recordedBy: string }[]>;
    },
  ) {
    const today = this.clock.today();
    const recorded: Recorded[] = [];
    for (const { row } of sides) {
      const { personId } = row;
      const decisions = of.decisions.get(row.id)!;
      const isPlan = (id: string) =>
        decisions.some((made) => made.id === id && made.startsOn > today);
      recorded.push(
        ...decisions.map(({ id, recordedBy }) => ({
          id,
          personId,
          recordedBy,
          isPlan: isPlan(id),
        })),
        ...of.corrections
          .get(row.id)!
          .map(({ id, recordedBy }) => ({ id, personId, recordedBy, isPlan: false })),
        ...of.callingsOff
          .get(row.id)!
          // The other ones follow from a decision, which is there itself.
          .filter(({ becauseOf }) => !becauseOf)
          .map(({ id, recordedBy, decisionId }) => ({
            ...{ id, personId, recordedBy, isPlan: isPlan(decisionId) },
          })),
      );
    }
    const isContested = sides.length === 2 && !this.#doAgree(sides);
    return {
      isContested,
      changesRegularTime: sides.length === 2 && !isContested && this.#changesRegularTime(sides),
      begun: sides.flatMap(({ categories, statuses }) => [
        ...begunChanges(categories, today),
        ...begunChanges(statuses, today),
      ]),
      planned: sides.flatMap(({ categories, statuses }) => [
        ...plannedChanges(categories, today),
        ...plannedChanges(statuses, today),
      ]),
      recorded,
    };
  }

  /** Whether they would be a Regular Member on other days than one of the two was. */
  #changesRegularTime(sides: Side[]): boolean {
    const today = this.clock.today();
    const [one, other] = sides.map(({ categories, statuses }) => ({
      categories: covering(withoutPlans(categories, today)),
      statuses: covering(withoutPlans(statuses, today)),
    })) as [Timeline, Timeline];
    const [first, second] = firstOf(sides) === sides[0] ? [one, other] : [other, one];
    const timeOf = ({ categories, statuses }: Timeline) =>
      JSON.stringify(regularTime(categories, statuses));
    const together = {
      categories: joined(first.categories, second.categories),
      statuses: joined(first.statuses, second.statuses),
    };
    return [one, other].some((side) => timeOf(side) !== timeOf(together));
  }

  /**
   * What both records say, and what follows if they are joined. Say whether the user may see changes
   * that are still to come, and what an HR Head has said.
   */
  async compare(
    one: string,
    other: string,
    { seesPlans, said }: { seesPlans: boolean; said: HrHeadSaid },
  ) {
    const having = await this.#sidesOf([one, other], said);
    const today = this.clock.today();
    const shown = <T extends Period>(periods: readonly T[] = []): T[] =>
      covering(seesPlans ? periods : withoutPlans(periods, today));
    const holding = this.#holding(having, said);
    return {
      sides: [one, other].map((id) => {
        const side = having.find(({ row }) => row.personId === id);
        return {
          joinedOn: side?.row.joinedOn ?? null,
          oldPaperId: side?.row.oldPaperId ?? null,
          periods: [
            ...shown(side?.stored.categories).map(ofCategory),
            ...shown(side?.stored.statuses).map(ofStatus),
          ],
        };
      }),
      memberNumber: having[0] ? firstOf(having).row.memberNumber : null,
      standing: holding ? await this.#joined(having, holding, seesPlans) : [],
    };
  }

  /** The Category and Status from the beginning. */
  async #joined(having: Side[], holding: Side, seesPlans: boolean): Promise<MergePeriod[]> {
    const other = having.find((side) => side !== holding);
    const today = this.clock.today();
    const [all, now] = [
      other && seesPlans && (await this.#after(holding, other)),
      { categories: other?.categories ?? [], statuses: other?.statuses ?? [] },
    ];
    if (all) {
      const categories = [...all.holding.categories, ...all.other.categories];
      const statuses = [...all.holding.statuses, ...all.other.statuses];
      return [
        ...covering(categories).map(ofCategory),
        ...covering(withoutBrokenPlans(statuses, categories, today).periods).map(ofStatus),
      ];
    }
    const shown = <T extends Period>(periods: readonly T[]) =>
      seesPlans ? periods : withoutPlans(periods, today);
    return [
      ...joined(shown(holding.categories), shown(now.categories)).map(ofCategory),
      ...joined(shown(holding.statuses), shown(now.statuses)).map(ofStatus),
    ];
  }

  /** The periods of both once they are joined. */
  async #after(holding: Side, other: Side) {
    const today = this.clock.today();
    const decisions = [
      ...(await this.#decisionsOf(holding.row.id, other.row.id)),
      ...[holding, other].flatMap(({ again }) => again),
    ];
    const recordedAt = ({ changeId }: Period) =>
      decisions.find(({ id }) => id === changeId)?.recordedAt;
    // An HR Head who says which one is right says so of its plans too.
    const isChosen = !this.#doAgree([holding, other]);
    const after = <T extends Period>(ofHolding: T[], ofOther: T[]) =>
      afterJoining(
        {
          ...{ holding: ofHolding, other: ofOther },
          plansOf: isChosen ? 'holding' : plansToKeep(ofHolding, ofOther, today, recordedAt),
        },
        today,
      );
    const categories = after(holding.categories, other.categories);
    const statuses = after(holding.statuses, other.statuses);
    return {
      holding: { categories: categories.holding, statuses: statuses.holding },
      other: { categories: categories.other, statuses: statuses.other },
    };
  }

  /**
   * Gives the Membership of one record to another of the same person. Call it within
   * `PeopleMerge.whileJoining`, once it is known that no HR Head has to be asked any more.
   */
  async join(from: string, to: string, said: HrHeadSaid): Promise<void> {
    const both = await this.#sidesOf([to, from], said);
    const { connection } = this.database;
    for (const { again } of both) {
      if (again.length > 0) await connection.insert(decision).values(again);
    }
    const [only, second] = both;
    if (only && !second) await this.#save(only, only);
    if (second) {
      const holding = this.#holding(both, said);
      if (!holding) throw new Error('No HR Head has said whose Category and Status are right');
      const other = both.find((side) => side !== holding)!;
      const after = await this.#after(holding, other);
      await this.#save(holding, after.holding);
      await this.#save(other, after.other);
      const kept = firstOf(both).row;
      const { id: otherId, oldPaperId } = both.find(({ row }) => row !== kept)!.row;
      for (const table of [categoryPeriod, statusPeriod, form, decision, correction]) {
        await connection
          .update(table)
          .set({ membershipId: kept.id })
          .where(eq(table.membershipId, otherId));
      }
      await connection
        .update(membership)
        .set({ mergedInto: kept.id })
        .where(or(eq(membership.id, otherId), eq(membership.mergedInto, otherId)));
      if (!kept.oldPaperId && oldPaperId) {
        await connection.update(membership).set({ oldPaperId }).where(eq(membership.id, kept.id));
      }
      await this.plans.settleAfterJoining(kept.id);
    }
    // Also those that were joined earlier, whose numbers lead to the person.
    await connection.update(membership).set({ personId: to }).where(eq(membership.personId, from));
  }

  /** Lets no two periods overlap once they are all of one Membership. */
  async #save({ row, stored }: Side, after: Timeline): Promise<void> {
    await this.periods.saveCategories(row.id, stored.categories, after.categories);
    await this.periods.saveStatuses(row.id, stored.statuses, after.statuses);
  }

  /** The one whose Category and Status hold as soon as it begins. Undefined if nobody knows. */
  #holding(having: Side[], { rightId }: HrHeadSaid): Side | undefined {
    if (having.length < 2 || this.#doAgree(having)) return having[0] && firstOf(having);
    return having.find(({ row }) => row.personId === rightId);
  }

  /**
   * Whether both say the same about every day on which both were Members, as far as it has come. What
   * is planned is left out, because a Records Officer who is told that they differ must not learn it.
   */
  #doAgree(sides: Side[]): boolean {
    const today = this.clock.today();
    const [one, other] = sides.map(({ categories, statuses }) => ({
      categories: withoutPlans(categories, today),
      statuses: withoutPlans(statuses, today),
    }));
    return (
      agree(one!.categories, other!.categories, ({ category }) => category) &&
      agree(
        one!.statuses,
        other!.statuses,
        ({ status, probationEndsOn }) => `${status} ${probationEndsOn}`,
      )
    );
  }

  /** The Memberships of these people, as many as have one. */
  async #sidesOf(personIds: readonly string[], said = NOTHING_SAID): Promise<Side[]> {
    const rows = await this.database.connection
      .select()
      .from(membership)
      .where(and(inArray(membership.personId, [...personIds]), isNull(membership.mergedInto)));
    const byPerson = new Map(rows.map((row) => [row.personId, row]));
    const ids = rows.map(({ id }) => id);
    const categories = await this.periods.categoriesOf(ids);
    const statuses = await this.periods.statusesOf(ids);
    const sides: Side[] = [];
    for (const personId of personIds) {
      const row = byPerson.get(personId);
      if (!row) continue;
      const stored = { categories: categories.get(row.id)!, statuses: statuses.get(row.id)! };
      sides.push({ row, stored, ...(await this.#counting(row.id, stored, said)) });
    }
    return sides;
  }

  /** The periods as they count, by what an HR Head has said. */
  async #counting(membershipId: string, stored: Timeline, said: HrHeadSaid) {
    const today = this.clock.today();
    const again: Side['again'] = [];
    if (said.notCounting.size === 0) return { ...stored, again };
    const decisions = await this.#decisionsOf(membershipId);
    const events: PlanEvent[] = [
      ...decisions.map(({ id, recordedAt }) => ({ changeId: id, at: recordedAt })),
      ...(await this.#callingsOff(membershipId)).map((off) => ({
        ...{ changeId: off.decisionId, at: off.recordedAt },
        ...{ calledOffBy: off.id, becauseOf: off.becauseOf },
      })),
    ];
    const newId = new Map<string, string>();
    const asNew = <T extends CategoryPeriod | StatusPeriod>(period: T): T => {
      const { changeId } = period;
      if (!newId.has(changeId)) {
        const made = { ...decisions.find(({ id }) => id === changeId)!, id: randomUUID() };
        newId.set(changeId, made.id);
        again.push(made);
      }
      const id = newId.get(changeId)!;
      return { ...period, id: randomUUID(), decisionId: id, changeId: id };
    };
    const categories = asItCounts(stored.categories, said, events, asNew, today);
    const statuses = asItCounts(stored.statuses, said, events, asNew, today);
    return { categories, statuses, again };
  }

  #decisionsOf(...membershipIds: string[]) {
    return this.database.connection
      .select()
      .from(decision)
      .where(inArray(decision.membershipId, membershipIds));
  }

  #correctionsOf(membershipIds: string[]) {
    const { id, membershipId, recordedBy } = correction;
    return this.database.connection
      .select({ id, membershipId, recordedBy })
      .from(correction)
      .where(inArray(membershipId, membershipIds));
  }

  #callingsOff(...membershipIds: string[]) {
    return this.database.connection
      .select({
        id: calledOff.id,
        membershipId: decision.membershipId,
        decisionId: calledOff.decisionId,
        becauseOf: calledOff.becauseOf,
        recordedAt: calledOff.recordedAt,
        recordedBy: calledOff.recordedBy,
      })
      .from(calledOff)
      .innerJoin(decision, eq(decision.id, calledOff.decisionId))
      .where(inArray(decision.membershipId, membershipIds));
  }
}

/** The one that began first, and of two that began on the same day, always the same one. */
const firstOf = (sides: Side[]): Side =>
  [...sides].sort(
    (one, other) =>
      one.row.joinedOn.localeCompare(other.row.joinedOn) ||
      one.row.memberNumber.localeCompare(other.row.memberNumber),
  )[0]!;

const ofCategory = ({ category, startsOn, endsOn }: CategoryPeriod) =>
  ({ kind: 'category', value: category, startsOn, endsOn }) satisfies MergePeriod;
const ofStatus = ({ status, startsOn, endsOn }: StatusPeriod) =>
  ({ kind: 'status', value: status, startsOn, endsOn }) satisfies MergePeriod;
