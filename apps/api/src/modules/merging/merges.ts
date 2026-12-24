import { createHash } from 'node:crypto';
import { HttpStatus, Inject, Injectable } from '@nestjs/common';
import type { Access, Permission } from '@wbssms/shared/access';
import type {
  DuplicatePairs,
  HrHeadAnswer,
  Merge,
  MergeComparison,
  Pair,
} from '@wbssms/shared/merging';
import { NoAccess, type User } from '../../platform/access.ts';
import { ApiError } from '../../platform/api-error.ts';
import { AttendanceMerge } from '../attendance/index.ts';
import { AuditTrail } from '../audit/index.ts';
import { CardMerge } from '../cards/index.ts';
import { LinkedPeople, LinkMerge } from '../identity/index.ts';
import { ImportMerge } from '../import/index.ts';
import { MembershipMerge } from '../membership/index.ts';
import {
  Duplicates,
  People,
  PeopleMerge,
  PersonalViews,
  type PersonOnDay,
} from '../people/index.ts';
import { HrHeadAnswers, nothingToDecide } from './hr-head-answers.ts';
import { HrHeadRequests } from './hr-head-requests.ts';
import { keyOf } from './pairs.ts';

/** Who is asking, and what they may do. */
export interface Asking {
  user: User;
  access: Access;
}

/** Whoever has one of these may see two records side by side. */
export const comparing = ['duplicates.resolve', 'decisions.record'] as const;

/**
 * Joins two records of one person into one. Each module that keeps something about people moves its
 * own part. This decides who may do it and in which order it is done, in one transaction.
 */
@Injectable()
export class Merges {
  constructor(
    @Inject(AuditTrail) private readonly audit: AuditTrail,
    @Inject(People) private readonly people: People,
    @Inject(Duplicates) private readonly duplicates: Duplicates,
    @Inject(PersonalViews) private readonly views: PersonalViews,
    @Inject(PeopleMerge) private readonly peopleMerge: PeopleMerge,
    @Inject(MembershipMerge) private readonly membershipMerge: MembershipMerge,
    @Inject(CardMerge) private readonly cardMerge: CardMerge,
    @Inject(LinkedPeople) private readonly linkedPeople: LinkedPeople,
    @Inject(LinkMerge) private readonly linkMerge: LinkMerge,
    @Inject(ImportMerge) private readonly importMerge: ImportMerge,
    @Inject(HrHeadAnswers) private readonly hrHeadAnswers: HrHeadAnswers,
    @Inject(HrHeadRequests) private readonly hrHeadRequests: HrHeadRequests,
    @Inject(AttendanceMerge) private readonly attendanceMerge: AttendanceMerge,
  ) {}

  /**
   * People who may be the same, ordered by name. A Records Officer gets those of whom they may join
   * both, and nothing tells them of others. An HR Head gets those about whom one has to decide. Those
   * whom an officer has sent to the HR Heads are among them.
   */
  async pairs(access: Access): Promise<DuplicatePairs> {
    const pairs = await this.#listedPairs();
    const about = await this.hrHeadAnswers.aboutAll(pairs.map(({ ids }) => ids));
    const people = await this.people.stillThere(pairs.flatMap(({ ids }) => ids));
    const items: DuplicatePairs['items'] = [];
    for (const [index, { ids, reasons }] of pairs.entries()) {
      const both = ids.map((id) => people.get(id)!) as [PersonOnDay, PersonOnDay];
      const mayJoin = both.every((person) => access.may('duplicates.resolve', person));
      if (!mayJoin && !both.every((person) => access.may('decisions.record', person))) continue;
      const needsHrHead = about[index]!.question !== null;
      if (mayJoin || needsHrHead) items.push({ people: both, reasons, needsHrHead });
    }
    const nameOf = ({ people: [{ givenName, fatherName }] }: (typeof items)[number]) =>
      `${givenName} ${fatherName}`;
    return { items: items.sort((a, b) => nameOf(a).localeCompare(nameOf(b), 'en')) };
  }

  async #listedPairs() {
    const pairs = await this.duplicates.undecidedPairs();
    const isThere = new Set(pairs.map(({ ids }) => keyOf(ids)));
    for (const [one, other] of await this.hrHeadRequests.open()) {
      if (isThere.has(keyOf([one, other]))) continue;
      const { reasons } = await this.duplicates.between(one, other);
      pairs.push({ ids: [one, other], reasons });
    }
    return pairs;
  }

  /** Both records side by side. Seeing the details of a child, or of a guardian, is logged. */
  async compare({ one, other }: Pair, asking: Asking): Promise<MergeComparison> {
    const both = await this.#requireBoth([one, other], asking.access);
    for (const person of both) {
      if (!asking.access.may('personal_details.view', person)) continue;
      await this.views.record(person, 'with family');
    }
    return this.#comparison(both, asking);
  }

  /** Remembers that they are two people, so that they are not in the list any more. */
  async decideNotDuplicate({ one, other }: Pair, access: Access): Promise<void> {
    await this.people.requireAllFor(access, 'duplicates.resolve', [one, other]);
    await this.duplicates.decideNotDuplicate(one, other);
    await this.hrHeadRequests.withdraw([one, other]);
  }

  /** Sends the pair to the HR Heads, one of whom has to decide before the two can be joined. */
  async askHrHead({ one, other }: Pair, asking: Asking): Promise<void> {
    const both = await this.people.requireAllFor(asking.access, 'duplicates.resolve', [one, other]);
    const { blockedBy, outcome } = await this.#comparison(both, asking);
    requireNotBlocked(blockedBy, one);
    if (!outcome.needsHrHead) throw nothingToDecide();
    await this.hrHeadRequests.ask([one, other], asking.user);
  }

  /** Records what an HR Head says about the two, which is a decision like any other. */
  async answer(answer: HrHeadAnswer, { user, access }: Asking): Promise<void> {
    const ids = [answer.one, answer.other];
    await this.people.requireAllFor(access, 'decisions.record', ids);
    await this.peopleMerge.whileJoining(answer.one, answer.other, async () => {
      const both = await this.people.requireAllFor(access, 'decisions.record', ids);
      if (await this.#objectionToDeciding(user, ids)) {
        throw new NoAccess(['decisions.record'], answer.one);
      }
      const { state } = await this.#comparison(both, { user, access });
      if (state !== answer.state) throw changedMeanwhile();
      await this.hrHeadAnswers.record(answer, user);
    });
  }

  /** Joins two records, or changes nothing. */
  async merge(answers: Merge, { user, access }: Asking): Promise<void> {
    const { keptId, mergedId } = answers;
    const ids = [keptId, mergedId];
    // Asked before anyone has to wait for this, and again once nothing changes any more.
    await this.people.requireAllFor(access, 'duplicates.resolve', ids);
    await this.peopleMerge.whileJoining(keptId, mergedId, async () => {
      const both = await this.people.requireAllFor(access, 'duplicates.resolve', ids);
      const { state, blockedBy } = await this.#comparison(both, { user, access });
      requireNotBlocked(blockedBy, keptId);
      if (state !== answers.state) throw changedMeanwhile();

      const { question, said } = await this.hrHeadAnswers.about(keptId, mergedId);
      if (question) {
        // Not why, for whoever joins records may not know who decided what.
        throw new ApiError(
          HttpStatus.CONFLICT,
          'merging.hr_head_needed',
          'An HR Head has to decide first whether these records can be joined',
        );
      }

      await this.membershipMerge.join(mergedId, keptId, said);
      await this.cardMerge.moveAll(mergedId, keptId);
      await this.linkMerge.moveAll(mergedId, keptId);
      await this.importMerge.moveAll(mergedId, keptId);
      await this.peopleMerge.join(answers, said);
      await this.audit.recordChanges(
        ids.map((personId) => ({
          action: personId === keptId ? 'merging.kept' : 'merging.merged',
          recordType: 'people.person',
          recordId: personId,
          personId,
          details: { with: personId === keptId ? mergedId : keptId },
        })),
      );
      // Holds up everyone at the door until the transaction ends, so nothing slow may follow it.
      await this.attendanceMerge.moveAll(mergedId, keptId);
    });
  }

  async #comparison(
    people: readonly PersonOnDay[],
    { user, access }: Asking,
  ): Promise<MergeComparison> {
    // In the same order whichever way round they were asked for, or `state` would differ.
    const [first, second] = [...people].sort((a, b) => (a.id < b.id ? -1 : 1)) as [
      PersonOnDay,
      PersonOnDay,
    ];
    const ids = [first.id, second.id] as const;
    const may = (permission: Permission) =>
      [first, second].every((person) => access.may(permission, person));
    const seesPlans = may('decision_details.view');
    const { question, said } = await this.hrHeadAnswers.about(...ids);
    const mayAnswer = may('decisions.record') && !(await this.#objectionToDeciding(user, ids));
    const records = await this.peopleMerge.compare(...ids, { access, seesPlans, said });
    const memberships = await this.membershipMerge.compare(...ids, { seesPlans, said });
    const withCard = await this.cardMerge.withCard(ids);
    const isOneOfThem = await this.linkMerge.isOneOf(user.id, ids);
    const attendance = await this.attendanceMerge.compare(...ids);

    const side = (person: PersonOnDay, index: 0 | 1) => {
      const { learnerFrom, details, family, periods } = records.sides[index]!;
      const { joinedOn, oldPaperId, periods: standing } = memberships.sides[index]!;
      return {
        ...person,
        ...{ learnerFrom, joinedOn, oldPaperId, details, family },
        periods: [...standing, ...periods],
        hasCard: withCard.has(person.id),
        sessions: attendance.sessions[index]!,
      };
    };
    const shown: Omit<MergeComparison, 'state'> = {
      sides: [side(first, 0), side(second, 1)],
      reasons: records.reasons,
      isDecidedNotDuplicate: records.isDecidedNotDuplicate,
      isListed:
        (records.reasons.length > 0 && !records.isDecidedNotDuplicate) ||
        (await this.hrHeadRequests.isOpen(ids)),
      blockedBy: isOneOfThem
        ? 'own_record'
        : records.isRelated
          ? 'related'
          : hasOneLeft(first, second)
            ? 'one_has_left'
            : null,
      mayJoin: may('duplicates.resolve'),
      question: mayAnswer ? question : null,
      outcome: {
        memberNumber: memberships.memberNumber,
        // Whoever does not decide learns nothing from whether there is one already.
        standing: question && !mayAnswer ? [] : memberships.standing,
        needsHrHead: question !== null,
        standingOf: said.rightId,
        sections: records.sections,
        needsPrimaryGuardian: records.needsPrimaryGuardian,
        endedTies: records.endedTies,
        sharedSessions: attendance.shared,
      },
    };
    return { ...shown, state: stateOf(shown) };
  }

  async #objectionToDeciding(user: User, ids: readonly string[]) {
    for (const id of ids) {
      const objection = await this.linkedPeople.objectionToDeciding(user.id, id);
      if (objection) return objection;
    }
    return null;
  }

  /** Two people whom the user may compare, as a Records Officer or as an HR Head. */
  async #requireBoth(ids: readonly string[], access: Access): Promise<PersonOnDay[]> {
    const people = await this.people.byIds(ids);
    const suffices = (permission: Permission) =>
      ids.every((id) => people.has(id) && access.may(permission, people.get(id)!));
    const permission =
      comparing.find(suffices) ??
      comparing.find((one) => access.mayAnywhere(one)) ??
      'duplicates.resolve';
    return this.people.requireAllFor(access, permission, ids);
  }
}

/** Then one of the two records is wrong, and joining them would hide which. */
const hasOneLeft = (...both: [PersonOnDay, PersonOnDay]): boolean =>
  both.some(({ isFormerLearner }) => isFormerLearner) &&
  both.some(
    ({ isLearner, memberNumber, status }) =>
      isLearner || (memberNumber !== null && status !== 'terminated'),
  );

function requireNotBlocked(blockedBy: MergeComparison['blockedBy'], personId: string): void {
  if (blockedBy === 'own_record') throw new NoAccess(['duplicates.resolve'], personId);
  if (blockedBy === 'related') {
    throw new ApiError(
      HttpStatus.CONFLICT,
      'merging.related',
      'They are on record as family of each other. End that first, if they are one person',
    );
  }
  if (blockedBy === 'one_has_left') {
    throw new ApiError(
      HttpStatus.CONFLICT,
      'merging.one_has_left',
      'One of them has left or died, and the other is still here. An HR Officer puts that right first',
    );
  }
}

/**
 * Stands for all that the user has seen, so that nothing else is joined. Only attendance is left out:
 * it may go on during a Session, and nobody decides anything about it. It says nothing of what the
 * user may not see, for whoever has it could try out what that might be.
 */
function stateOf({ sides, ...rest }: Omit<MergeComparison, 'state'>): string {
  const seen = {
    ...rest,
    outcome: { ...rest.outcome, sharedSessions: undefined },
    sides: sides.map((side) => ({ ...side, sessions: undefined })),
  };
  return createHash('sha256').update(JSON.stringify(seen)).digest('hex');
}

const changedMeanwhile = () =>
  new ApiError(
    HttpStatus.CONFLICT,
    'merging.changed_meanwhile',
    'One of the two records has changed since they were compared. Compare them again',
  );
