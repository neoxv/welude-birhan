import { randomUUID } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import type { CallingOff } from '@wbssms/shared/decisions';
import { Clock } from '../../platform/clock.ts';
import { Database } from '../../platform/database/database.ts';
import { planState, withoutChange } from '../../platform/database/periods.ts';
import { brokenSpecialRegular } from './decision-rules.ts';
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

  /** Calls one off under this new id. Says if none with this id is planned, or if another one of its kind follows it. */
  async callOff(
    membershipId: string,
    id: string,
    { plannedId, reason, decisionReference }: CallingOff,
  ): Promise<ReturnType<typeof planState>> {
    const today = this.clock.today();
    const statuses = await this.periods.statuses(membershipId);
    const ofStatus = planState(statuses, plannedId, today);
    const ofCategory = planState(await this.periods.categories(membershipId), plannedId, today);
    if (ofStatus === 'last') {
      await this.periods.saveStatuses(membershipId, statuses, withoutChange(statuses, plannedId));
    } else if (ofCategory === 'last') await this.#withoutCategory(membershipId, plannedId);
    else return ofStatus === 'none' ? ofCategory : ofStatus;

    await this.#record(id, plannedId, { reason, decisionReference });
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
    why: { reason: string; decisionReference: string | null } | { becauseOf: string },
  ): Promise<void> {
    await this.database.connection
      .insert(calledOff)
      .values({ ...why, id, decisionId, recordedAt: this.clock.now() });
  }
}
