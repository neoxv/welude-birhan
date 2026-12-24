import { randomUUID } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import { Clock } from '../../platform/clock.ts';
import { Database } from '../../platform/database/database.ts';
import { inForce, planState, withoutChange } from '../../platform/database/periods.ts';
import type { CallingOffBy } from '../people/index.ts';
import { brokenSpecialRegular, withoutBrokenPlans } from './decision-rules.ts';
import { Periods } from './periods.ts';
import { calledOff } from './tables.ts';

/** Decisions about a Membership that are still to come. Call these in a transaction with its lock. */
@Injectable()
export class Plans {
  constructor(
    @Inject(Database) private readonly database: Database,
    @Inject(Clock) private readonly clock: Clock,
    @Inject(Periods) private readonly periods: Periods,
  ) {}

  /** Calls one off. Says if none with this id is planned, or if another one of its kind follows it. */
  async callOff(
    membershipId: string,
    { plannedId, id, reason, decisionReference, recordedBy }: CallingOffBy,
  ): Promise<ReturnType<typeof planState>> {
    const today = this.clock.today();
    const statuses = await this.periods.statuses(membershipId);
    const ofStatus = planState(statuses, plannedId, today);
    const ofCategory = planState(await this.periods.categories(membershipId), plannedId, today);
    if (ofStatus === 'last') {
      await this.periods.saveStatuses(membershipId, statuses, withoutChange(statuses, plannedId));
    } else if (ofCategory === 'last') await this.#withoutCategory(membershipId, plannedId);
    else return ofStatus === 'none' ? ofCategory : ofStatus;

    await this.#record(id, plannedId, { reason, decisionReference, recordedBy });
    if (ofStatus === 'last') await this.settleSpecialRegular(membershipId, plannedId);
    return 'last';
  }

  /**
   * Calls off Special Regular that is still to come if, with the Statuses that are now on record, the
   * years would not be full or the person would have left. Call it after every change of Status, with
   * the decision that led to it.
   */
  async settleSpecialRegular(membershipId: string, becauseOf: string): Promise<void> {
    const statuses = await this.periods.statuses(membershipId);
    const categories = await this.periods.categories(membershipId);
    const broken = brokenSpecialRegular(statuses, categories, this.clock.today());
    if (!broken) return;
    await this.#withoutCategory(membershipId, broken);
    await this.#record(randomUUID(), broken, { becauseOf });
  }

  /**
   * The same after two records of the person were joined: what was planned of one Membership may leave
   * no room for Special Regular that was planned of the other. Nor can a Status go on that rested on
   * one that does not count.
   */
  async settleAfterJoining(membershipId: string): Promise<void> {
    const before = await this.periods.statuses(membershipId);
    const categories = await this.periods.categories(membershipId);
    const { periods, impossible } = withoutBrokenPlans(before, categories, this.clock.today());
    if (impossible.length > 0) await this.periods.saveStatuses(membershipId, before, periods);
    for (const decisionId of impossible) {
      const { startsOn } = before.find(({ changeId }) => changeId === decisionId)!;
      // The one that it was to follow, whether it counts or not.
      const last = before.findLast((one) => one.decisionId && one.startsOn < startsOn);
      if (last) await this.#record(randomUUID(), decisionId, { becauseOf: last.decisionId! });
    }
    const statuses = await this.periods.statuses(membershipId);
    const cause = inForce(statuses).findLast(({ decisionId }) => decisionId)?.decisionId;
    if (cause) await this.settleSpecialRegular(membershipId, cause);
  }

  async #withoutCategory(membershipId: string, decisionId: string): Promise<void> {
    const categories = await this.periods.categories(membershipId);
    await this.periods.saveCategories(
      membershipId,
      categories,
      withoutChange(categories, decisionId),
    );
  }

  async #record(
    id: string,
    decisionId: string,
    why:
      | { reason: string; decisionReference: string | null; recordedBy: string }
      | { becauseOf: string },
  ): Promise<void> {
    await this.database.connection
      .insert(calledOff)
      .values({ ...why, id, decisionId, recordedAt: this.clock.now() });
  }
}
