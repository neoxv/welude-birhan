import { createHash, randomUUID } from 'node:crypto';
import { HttpStatus, Inject, Injectable } from '@nestjs/common';
import type { MergePeriod, StandingChoice } from '@wbssms/shared/merging';
import { and, desc, eq, inArray, or } from 'drizzle-orm';
import { ApiError } from '../../platform/api-error.ts';
import { Clock } from '../../platform/clock.ts';
import { Database } from '../../platform/database/database.ts';
import {
  afterJoining,
  agree,
  covering,
  joined,
  plansToKeep,
} from '../../platform/database/joined-periods.ts';
import { type Period, withoutPlans } from '../../platform/database/periods.ts';
import { AuditTrail, changesBetween } from '../audit/index.ts';
import { type CategoryPeriod, Periods, type StatusPeriod } from './periods.ts';
import {
  categoryPeriod,
  decision,
  form,
  isOf,
  membership,
  standingChoice,
  statusPeriod,
} from './tables.ts';

interface Side {
  row: typeof membership.$inferSelect;
  categories: CategoryPeriod[];
  statuses: StatusPeriod[];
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
    @Inject(AuditTrail) private readonly audit: AuditTrail,
    @Inject(Periods) private readonly periods: Periods,
  ) {}

  /**
   * What both records say, and what follows if they are joined. Say whether the user may see changes
   * that are still to come.
   */
  async compare(one: string, other: string, { seesPlans }: { seesPlans: boolean }) {
    const sides = [await this.#sideOf(one), await this.#sideOf(other)];
    const today = this.clock.today();
    const shown = <T extends Period>(periods: readonly T[] = []): T[] =>
      covering(seesPlans ? periods : withoutPlans(periods, today));
    const having = sides.filter((side) => side !== undefined);
    const isOpen = having.length === 2 && !this.#doAgree(having);
    const holding = await this.#holding(having);
    return {
      sides: sides.map((side) => ({
        joinedOn: side?.row.joinedOn ?? null,
        oldPaperId: side?.row.oldPaperId ?? null,
        periods: [
          ...shown(side?.categories).map(ofCategory),
          ...shown(side?.statuses).map(ofStatus),
        ],
      })),
      memberNumber: having[0] ? firstOf(having).row.memberNumber : null,
      needsStanding: isOpen,
      standingOf: isOpen ? (holding?.row.personId ?? null) : null,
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
      return [
        ...covering([...all.holding.categories, ...all.other.categories]).map(ofCategory),
        ...covering([...all.holding.statuses, ...all.other.statuses]).map(ofStatus),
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
    const decisions = await this.database.connection
      .select({ id: decision.id, recordedAt: decision.recordedAt })
      .from(decision)
      .where(inArray(decision.membershipId, [holding.row.id, other.row.id]));
    const recordedAt = ({ changeId }: Period) =>
      decisions.find(({ id }) => id === changeId)?.recordedAt;
    // Whoever says which one is right has seen what is planned.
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

  /** Whether an HR Head still has to say whose Category and Status are right. */
  async needsStanding(one: string, other: string): Promise<boolean> {
    const having = [await this.#sideOf(one), await this.#sideOf(other)].filter(
      (side) => side !== undefined,
    );
    return having.length === 2 && !(await this.#holding(having));
  }

  /** Records what an HR Head says. Call it in a transaction that has locked both people. */
  async chooseStanding({ rightId, otherId, reason, decisionReference }: StandingChoice) {
    const [right, other] = [await this.#sideOf(rightId), await this.#sideOf(otherId)];
    if (!right || !other || this.#doAgree([right, other])) {
      throw new ApiError(
        HttpStatus.CONFLICT,
        'merging.standing_agrees',
        'There is nothing to decide about these two Memberships',
      );
    }
    const id = randomUUID();
    await this.database.connection.insert(standingChoice).values({
      ...{ id, rightId: right.row.id, otherId: other.row.id, state: stateOf([right, other]) },
      ...{ reason, decisionReference, recordedAt: this.clock.now() },
    });
    for (const personId of [rightId, otherId]) {
      await this.audit.recordChange({
        action: 'membership.standing_chosen',
        recordType: 'membership.standing_choice',
        recordId: id,
        personId,
        changes: changesBetween(
          null,
          { isRight: personId === rightId, reason, decisionReference },
          { sensitive: 'all' },
        ),
      });
    }
  }

  /**
   * Gives the Membership of one record to another of the same person. Call it within
   * `PeopleMerge.whileJoining`. It refuses the merge if only an HR Head can say what is right.
   */
  async join(from: string, to: string): Promise<void> {
    const [ofTo, ofFrom] = [await this.#sideOf(to), await this.#sideOf(from)];
    const { connection } = this.database;
    if (ofFrom && ofTo) {
      const both = [ofTo, ofFrom];
      const holding = await this.#holding(both);
      if (!holding) throw standingNeeded();
      await this.#makeRoom(
        holding,
        both.find((side) => side !== holding)!,
      );
      const kept = firstOf(both).row;
      const { id: otherId, oldPaperId } = both.find(({ row }) => row !== kept)!.row;
      for (const table of [categoryPeriod, statusPeriod, form, decision]) {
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
    }
    // Also those that were joined earlier, whose numbers lead to the person.
    await connection.update(membership).set({ personId: to }).where(eq(membership.personId, from));
  }

  /** Lets no two periods overlap once they are all of one Membership. */
  async #makeRoom(holding: Side, other: Side): Promise<void> {
    const after = await this.#after(holding, other);
    for (const [side, to] of [
      [holding, after.holding],
      [other, after.other],
    ] as const) {
      await this.periods.saveCategories(side.row.id, side.categories, to.categories);
      await this.periods.saveStatuses(side.row.id, side.statuses, to.statuses);
    }
  }

  /** The one whose Category and Status hold as soon as it begins. Undefined if nobody knows. */
  async #holding(having: Side[]): Promise<Side | undefined> {
    if (having.length < 2 || this.#doAgree(having)) return having[0] && firstOf(having);
    const ids = having.map(({ row }) => row.id);
    const [said] = await this.database.connection
      .select({ rightId: standingChoice.rightId, state: standingChoice.state })
      .from(standingChoice)
      .where(and(inArray(standingChoice.rightId, ids), inArray(standingChoice.otherId, ids)))
      .orderBy(desc(standingChoice.recordedAt))
      .limit(1);
    // Whatever was recorded since then, the HR Head has not seen.
    if (said?.state !== stateOf(having)) return undefined;
    return having.find(({ row }) => row.id === said.rightId);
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

  async #sideOf(personId: string): Promise<Side | undefined> {
    const [row] = await this.database.connection.select().from(membership).where(isOf(personId));
    if (!row) return undefined;
    return {
      row,
      categories: await this.periods.categories(row.id),
      statuses: await this.periods.statuses(row.id),
    };
  }
}

/** The one that began first, and of two that began on the same day, always the same one. */
const firstOf = (sides: Side[]): Side =>
  [...sides].sort(
    (one, other) =>
      one.row.joinedOn.localeCompare(other.row.joinedOn) ||
      one.row.memberNumber.localeCompare(other.row.memberNumber),
  )[0]!;

/** Stands for both timelines, whichever comes first. */
const stateOf = (sides: Side[]): string =>
  createHash('sha256')
    .update(
      JSON.stringify(
        sides
          .map(({ row, categories, statuses }) => [
            row.id,
            covering(categories).map(({ category, startsOn, endsOn }) => [
              ...[category, startsOn, endsOn],
            ]),
            covering(statuses).map(({ status, startsOn, endsOn, probationEndsOn }) => [
              ...[status, startsOn, endsOn, probationEndsOn],
            ]),
          ])
          .sort(([one], [other]) => (one! < other! ? -1 : 1)),
      ),
    )
    .digest('hex');

const ofCategory = ({ category, startsOn, endsOn }: CategoryPeriod) =>
  ({ kind: 'category', value: category, startsOn, endsOn }) satisfies MergePeriod;
const ofStatus = ({ status, startsOn, endsOn }: StatusPeriod) =>
  ({ kind: 'status', value: status, startsOn, endsOn }) satisfies MergePeriod;

const standingNeeded = () =>
  new ApiError(
    HttpStatus.CONFLICT,
    'merging.standing_needed',
    'The two Memberships do not agree. An HR Head has to say which one is right first',
  );
