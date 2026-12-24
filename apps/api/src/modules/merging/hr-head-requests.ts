import { randomUUID } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import { and, eq, isNull } from 'drizzle-orm';
import type { User } from '../../platform/access.ts';
import { Clock } from '../../platform/clock.ts';
import { Database } from '../../platform/database/database.ts';
import { AuditTrail } from '../audit/index.ts';
import { People } from '../people/index.ts';
import { idsOf, type PairOfIds } from './pairs.ts';
import { hrHeadRequest } from './tables.ts';

/**
 * Pairs that a Records Officer has sent to the HR Heads. Their list has by itself only those who are
 * alike and whom nobody has taken for two people.
 */
@Injectable()
export class HrHeadRequests {
  constructor(
    @Inject(Database) private readonly database: Database,
    @Inject(Clock) private readonly clock: Clock,
    @Inject(AuditTrail) private readonly audit: AuditTrail,
    @Inject(People) private readonly people: People,
  ) {}

  /** All of whom both are still on record. */
  async open(): Promise<PairOfIds[]> {
    const requests = await this.database.connection
      .select({ oneId: hrHeadRequest.oneId, otherId: hrHeadRequest.otherId })
      .from(hrHeadRequest)
      .where(isNull(hrHeadRequest.withdrawnAt));
    const people = await this.people.byIds(requests.flatMap((ids) => [ids.oneId, ids.otherId]));
    return requests
      .filter(({ oneId, otherId }) => people.has(oneId) && people.has(otherId))
      .map(({ oneId, otherId }) => [oneId, otherId]);
  }

  async isOpen(pair: PairOfIds): Promise<boolean> {
    const found = await this.database.connection
      .select({ id: hrHeadRequest.id })
      .from(hrHeadRequest)
      .where(isOpenAbout(pair));
    return found.length > 0;
  }

  /** Doing it again changes nothing. */
  async ask(pair: PairOfIds, user: User): Promise<void> {
    await this.database.transaction(async () => {
      const [made] = await this.database.connection
        .insert(hrHeadRequest)
        .values({
          ...{ id: randomUUID(), ...idsOf(pair) },
          ...{ recordedAt: this.clock.now(), recordedBy: user.id },
        })
        .onConflictDoNothing()
        .returning({ id: hrHeadRequest.id });
      if (made) await this.#log('merging.hr_head_asked', made.id, pair);
    });
  }

  /** An officer has said that they are two people. */
  async withdraw(pair: PairOfIds): Promise<void> {
    await this.database.transaction(async () => {
      const [withdrawn] = await this.database.connection
        .update(hrHeadRequest)
        .set({ withdrawnAt: this.clock.now() })
        .where(isOpenAbout(pair))
        .returning({ id: hrHeadRequest.id });
      if (withdrawn) await this.#log('merging.hr_head_not_asked', withdrawn.id, pair);
    });
  }

  async #log(action: `merging.${string}`, recordId: string, pair: PairOfIds): Promise<void> {
    await this.audit.recordChanges(
      pair.map((personId) => ({
        ...{ action, recordType: 'merging.hr_head_request', recordId, personId },
      })),
    );
  }
}

const isOpenAbout = (pair: PairOfIds) => {
  const { oneId, otherId } = idsOf(pair);
  return and(
    eq(hrHeadRequest.oneId, oneId),
    eq(hrHeadRequest.otherId, otherId),
    isNull(hrHeadRequest.withdrawnAt),
  );
};
