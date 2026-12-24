import { randomUUID } from 'node:crypto';
import { HttpStatus, Inject, Injectable } from '@nestjs/common';
import type { HrHeadAnswer, HrHeadQuestion } from '@wbssms/shared/merging';
import { and, desc, eq } from 'drizzle-orm';
import type { User } from '../../platform/access.ts';
import { ApiError } from '../../platform/api-error.ts';
import { Clock } from '../../platform/clock.ts';
import { Database } from '../../platform/database/database.ts';
import { type HrHeadSaid, NOTHING_SAID } from '../../platform/database/joined-periods.ts';
import { AuditTrail, SENSITIVE } from '../audit/index.ts';
import { LinkMerge } from '../identity/index.ts';
import { MembershipMerge } from '../membership/index.ts';
import { PeopleMerge } from '../people/index.ts';
import { hrHeadAnswer } from './tables.ts';

/**
 * When an HR Head who is neither of the two people has to agree to a merge, and what they said:
 *
 * - The two Memberships do not agree. To say which one is right is a change of a Category or Status.
 * - Something was decided about one by an account that is or was that of the other. Joined, somebody
 *   would have decided about themselves.
 * - They would have been a Regular Member on other days, on which Special Regular rests.
 *
 * An answer covers all that was on record then, planned changes too. It holds until something that
 * has begun is on record which it did not cover. A plan that comes later must not be noticed by
 * whoever may not see plans, so it does not end the answer. One that was recorded, or called off, by
 * an account of the other then simply does not count.
 */
@Injectable()
export class HrHeadAnswers {
  constructor(
    @Inject(Database) private readonly database: Database,
    @Inject(Clock) private readonly clock: Clock,
    @Inject(AuditTrail) private readonly audit: AuditTrail,
    @Inject(PeopleMerge) private readonly peopleMerge: PeopleMerge,
    @Inject(MembershipMerge) private readonly membershipMerge: MembershipMerge,
    @Inject(LinkMerge) private readonly linkMerge: LinkMerge,
  ) {}

  /** What an HR Head still has to decide about the two, or null, and what one has said. */
  async about(
    one: string,
    other: string,
  ): Promise<{ question: HrHeadQuestion | null; said: HrHeadSaid }> {
    const { isContested, changesRegularTime, begun, byTheOther, accounts } = await this.#onRecord(
      one,
      other,
    );
    const because: HrHeadQuestion['because'] = [
      ...(byTheOther.length > 0 ? (['own_decision'] as const) : []),
      ...(changesRegularTime ? (['regular_since'] as const) : []),
    ];

    const [last] = await this.database.connection
      .select()
      .from(hrHeadAnswer)
      .where(isAbout(one, other))
      .orderBy(desc(hrHeadAnswer.sequence))
      .limit(1);
    const isNew = (id: string) => !last?.seen.includes(id);
    const holds =
      last !== undefined &&
      !(isContested && !last.rightId) &&
      // They may have turned out to be one of the two.
      !accounts.has(last.recordedBy) &&
      !begun.some(isNew) &&
      byTheOther.every(({ id, isPlan }) =>
        // It may have come out only later whose account it was. That tells of no plan.
        isNew(id) ? isPlan : last.byTheOther.includes(id),
      );
    const said: HrHeadSaid = holds
      ? {
          rightId: isContested ? last.rightId : null,
          seen: new Set(last.seen),
          planned: new Set(last.planned),
          notCounting: new Set(byTheOther.map(({ id }) => id).filter(isNew)),
        }
      : NOTHING_SAID;
    const isNeeded = !holds && (isContested || because.length > 0);
    return { question: isNeeded ? { isContested, because } : null, said };
  }

  /** Records what an HR Head says. Call it within `PeopleMerge.whileJoining`. */
  async record({ one, other, rightId, reason, decisionReference }: HrHeadAnswer, user: User) {
    const { question } = await this.about(one, other);
    if (!question) {
      throw new ApiError(
        HttpStatus.CONFLICT,
        'merging.nothing_to_decide',
        'There is nothing to decide about these two records',
      );
    }
    if (question.isContested && rightId !== one && rightId !== other) {
      throw new ApiError(
        HttpStatus.BAD_REQUEST,
        'merging.choice_needed',
        'The two Memberships do not agree, so say which one is right',
        [{ path: 'rightId', message: 'must be the id of one of the two people' }],
      );
    }
    const { begun, planned, recorded, byTheOther } = await this.#onRecord(one, other);
    const id = randomUUID();
    const [oneId, otherId] = [one, other].sort() as [string, string];
    await this.database.connection.insert(hrHeadAnswer).values({
      ...{ id, oneId, otherId, reason, decisionReference },
      rightId: question.isContested ? rightId : null,
      seen: [...new Set([...begun, ...planned, ...recorded.map((change) => change.id)])],
      planned: [...new Set(planned)],
      byTheOther: byTheOther.map((change) => change.id),
      ...{ recordedAt: this.clock.now(), recordedBy: user.id },
    });
    for (const personId of [one, other]) {
      await this.audit.recordChange({
        action: 'merging.hr_head_answered',
        recordType: 'merging.hr_head_answer',
        recordId: id,
        personId,
        // The same whatever was asked, because Auditors may not know the standing of a person.
        changes: { answer: SENSITIVE },
      });
    }
  }

  async #onRecord(one: string, other: string) {
    const ofMemberships = await this.membershipMerge.question(one, other);
    const ofSections = await this.peopleMerge.recorded(one, other);
    const recorded = [...ofMemberships.recorded, ...ofSections.recorded];
    const accounts = await this.linkMerge.accountsOf([one, other]);
    return {
      ...ofMemberships,
      begun: [...ofMemberships.begun, ...ofSections.begun],
      planned: [...ofMemberships.planned, ...ofSections.planned],
      recorded,
      /** Those that an account of the one, or nobody knows which, recorded about the other. */
      byTheOther: recorded.filter(
        ({ personId, recordedBy }) =>
          recordedBy === null || accounts.get(personId === one ? other : one)!.has(recordedBy),
      ),
      /** All that are or were linked to either. */
      accounts: new Set([...accounts.values()].flatMap((of) => [...of])),
    };
  }
}

const isAbout = (one: string, other: string) => {
  const [oneId, otherId] = [one, other].sort() as [string, string];
  return and(eq(hrHeadAnswer.oneId, oneId), eq(hrHeadAnswer.otherId, otherId));
};
