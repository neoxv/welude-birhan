import { randomUUID } from 'node:crypto';
import { HttpStatus, Inject, Injectable } from '@nestjs/common';
import type { Access } from '@wbssms/shared/access';
import type { IsoDate } from '@wbssms/shared/calendar';
import {
  type CallingOff,
  type CategoryDecision,
  type NewDecision,
  type PlannedChange,
  type PossibleDecisions,
  referencesFor,
  type StatusDecision,
} from '@wbssms/shared/decisions';
import { Category, Status } from '@wbssms/shared/standing';
import { NoAccess, type User } from '../../platform/access.ts';
import { ApiError } from '../../platform/api-error.ts';
import { Clock } from '../../platform/clock.ts';
import { Database } from '../../platform/database/database.ts';
import { withChange, withoutChange } from '../../platform/database/periods.ts';
import { AuditTrail, SENSITIVE } from '../audit/index.ts';
import { LinkedPeople } from '../identity/index.ts';
import { People, type PersonOnDay, SectionMoves } from '../people/index.ts';
import { Lists, Sections } from '../settings/index.ts';
import {
  brokenSpecialRegular,
  momentOf,
  objectionToEnd,
  objectionToSpecialRegular,
  objectionToStatus,
  statusesDecided,
  yearsOf,
} from './decision-rules.ts';
import { Memberships } from './memberships.ts';
import { isTakenBackBy, Periods, statusPeriods } from './periods.ts';
import { Plans } from './plans.ts';
import { decision as decisionTable } from './tables.ts';

/** Records what the school decided on paper about a person. */
@Injectable()
export class Decisions {
  constructor(
    @Inject(Database) private readonly database: Database,
    @Inject(Clock) private readonly clock: Clock,
    @Inject(AuditTrail) private readonly audit: AuditTrail,
    @Inject(People) private readonly people: People,
    @Inject(SectionMoves) private readonly sectionMoves: SectionMoves,
    @Inject(LinkedPeople) private readonly linkedPeople: LinkedPeople,
    @Inject(Sections) private readonly sections: Sections,
    @Inject(Lists) private readonly lists: Lists,
    @Inject(Memberships) private readonly memberships: Memberships,
    @Inject(Periods) private readonly periods: Periods,
    @Inject(Plans) private readonly plans: Plans,
  ) {}

  /** What this user can decide about the person with effect from that day. */
  async possible(
    personId: string,
    on: IsoDate,
    access: Access,
    user: User,
  ): Promise<PossibleDecisions> {
    const person = await this.people.requireFor(access, 'decisions.record', personId);
    const blockedBy = await this.linkedPeople.objectionToDeciding(user.id, personId);
    const membershipId = await this.memberships.idOf(personId);
    const today = this.clock.today();
    const statuses = membershipId ? await this.periods.statuses(membershipId) : [];
    const categories = membershipId ? await this.periods.categories(membershipId) : [];
    const moment = membershipId ? momentOf(statuses, categories, on, today) : undefined;
    const section = await this.sectionMoves.placeOn(person, on);
    /** Whether Special Regular that is still to come would be called off with these Statuses. */
    const endsSpecialRegular = (after: typeof statuses) =>
      brokenSpecialRegular(after, categories, today) !== undefined;
    const planned: PlannedChange[] = [];
    if (moment?.status.plan) {
      const { changeId: id, status: value, startsOn } = moment.status.plan;
      const ends = endsSpecialRegular(withoutChange(statuses, id));
      planned.push({ kind: 'status', id, value, startsOn, endsSpecialRegular: ends });
    }
    if (moment?.category.plan) {
      const { changeId: id, category: value, startsOn } = moment.category.plan;
      planned.push({ kind: 'category', id, value, startsOn, endsSpecialRegular: false });
    }
    if (section.plan) {
      const { changeId: id, sectionId: value, startsOn } = section.plan;
      planned.push({ kind: 'section', id, value, startsOn, endsSpecialRegular: false });
    }
    const isRegular = moment?.category.present?.category === 'regular';
    const decisions = {
      statuses: moment ? Status.options.filter((to) => !objectionToStatus(to, moment)) : [],
      categories:
        moment && !objectionToSpecialRegular(moment) ? [Category.enum.special_regular] : [],
      sections: section.objection
        ? []
        : (await this.sections.on(on))
            .map(({ id }) => id)
            .filter((id) => id !== section.present?.sectionId),
      planned,
    };
    const afterwards = (status: Status) =>
      withChange(
        statuses,
        statusPeriods([{ status, startsOn: on }], { decisionId: randomUUID() }),
        today,
      );
    return {
      blockedBy,
      ...(blockedBy ? { statuses: [], categories: [], sections: [], planned: [] } : decisions),
      endsSpecialRegular: blockedBy
        ? []
        : decisions.statuses.filter((status) => endsSpecialRegular(afterwards(status))),
      earliest: {
        status: moment?.status.earliest ?? null,
        category: moment?.category.earliest ?? null,
        section: section.earliest ?? null,
      },
      earliestTermination: moment
        ? [moment.status.earliest!, moment.mayLeaveFrom ?? ''].sort().at(-1)!
        : null,
      takesBackTurning18:
        (!blockedBy && categories.find((period) => isTakenBackBy(period, on))?.startsOn) || null,
      replaces: {
        status: moment?.status.replaces ?? null,
        category: moment?.category.replaces ?? null,
        section: section.replaces ?? null,
      },
      category: moment?.category.present?.category ?? null,
      regularYears: isRegular ? yearsOf(moment.regular.days, on) : null,
    };
  }

  /**
   * Records a decision with everything that follows from it, or nothing. Of two about the same person
   * at the same moment, the second is judged by what the first has changed.
   */
  async record(personId: string, decision: NewDecision, access: Access, user: User): Promise<void> {
    await this.database.transaction(async () => {
      await this.people.lock(personId);
      const person = await this.people.requireFor(access, 'decisions.record', personId);
      if (await this.linkedPeople.objectionToDeciding(user.id, personId)) {
        throw new NoAccess(['decisions.record'], personId);
      }
      await this.audit.recordChange({
        action: 'membership.decision_recorded',
        recordType: 'membership.decision',
        recordId: await this.#carryOut(person, decision, user.id),
        personId,
        // The same for every kind. Auditors may not know the standing of a person, and the names of
        // the fields would tell them who was Terminated, or moved to another school.
        changes: { decision: SENSITIVE },
      });
    });
  }

  /** Gives the id of what was recorded. */
  async #carryOut(person: PersonOnDay, decision: NewDecision, userId: string): Promise<string> {
    if (decision.kind === 'section') return this.sectionMoves.move(person, decision, userId);
    if (decision.kind === 'calling_off') return this.#callOff(person.id, decision, userId);
    return this.#recordForMembership(person, decision, userId);
  }

  async #callOff(personId: string, decision: CallingOff, userId: string): Promise<string> {
    // Not the id of the plan: an entry in the log that names it again would tell what this was.
    const id = randomUUID();
    const membershipId = await this.memberships.idOf(personId);
    const callingOff = { ...decision, id, recordedBy: userId };
    let state = membershipId ? await this.plans.callOff(membershipId, callingOff) : 'none';
    if (state === 'none') state = await this.sectionMoves.callOff(personId, callingOff);
    if (state === 'last') return id;
    throw state === 'followed'
      ? new ApiError(
          HttpStatus.CONFLICT,
          'membership.later_plan',
          'Another change of the same kind is planned after this one',
        )
      : new ApiError(
          HttpStatus.CONFLICT,
          'membership.nothing_planned',
          'No such change is still to come',
        );
  }

  async #recordForMembership(
    person: PersonOnDay,
    decision: StatusDecision | CategoryDecision,
    userId: string,
  ): Promise<string> {
    const membershipId = await this.memberships.idOf(person.id);
    if (!membershipId) {
      throw new ApiError(HttpStatus.CONFLICT, 'membership.not_a_member', 'This is not a Member');
    }
    const moment = momentOf(
      await this.periods.statuses(membershipId),
      await this.periods.categories(membershipId),
      decision.startsOn,
      this.clock.today(),
    );
    const objection =
      decision.kind === 'status'
        ? objectionToStatus(decision.status, moment)
        : objectionToSpecialRegular(moment);
    if (objection) throw objection;
    if (decision.kind === 'status') await this.#requireEvidence(decision);

    const decisionId = randomUUID();
    await this.database.connection.insert(decisionTable).values({
      ...contentsOf(decision),
      ...{ id: decisionId, membershipId, recordedAt: this.clock.now(), recordedBy: userId },
    });
    const source = { decisionId };
    if (decision.kind === 'status') {
      const statuses = statusesDecided(decision, moment.category.present!.category);
      await this.periods.setStatuses(membershipId, statuses, source);
      if (decision.status === 'terminated') {
        await this.periods.undoComingOfAge(membershipId, decision.startsOn, decisionId);
      }
      await this.plans.settleSpecialRegular(membershipId, decisionId);
    } else {
      const { category, startsOn } = decision;
      await this.periods.setCategory(membershipId, { category, startsOn }, source);
    }
    return decisionId;
  }

  /** What the papers must say. */
  async #requireEvidence(decision: StatusDecision): Promise<void> {
    const objection = objectionToEnd(decision, this.clock.today());
    if (objection) throw objection;
    if (decision.status !== 'terminated') return;
    const { code } = await this.lists.require('termination_reasons', decision.terminationReasonId);
    const missing = referencesFor(code).filter((reference) => !decision[reference]);
    if (missing.length === 0) return;
    throw new ApiError(
      HttpStatus.BAD_REQUEST,
      'membership.reference_needed',
      'The Membership cannot end for this reason without the reference',
      missing.map((path) => ({ path, message: 'is needed for this reason' })),
    );
  }
}

type Said = Omit<
  typeof decisionTable.$inferSelect,
  'id' | 'membershipId' | 'recordedAt' | 'recordedBy' | 'correctedIn'
>;

/** The decision in the columns of its row. */
const contentsOf = (decision: StatusDecision | CategoryDecision): Said => ({
  status: decision.kind === 'status' ? decision.status : null,
  category: decision.kind === 'category' ? decision.category : null,
  startsOn: decision.startsOn,
  endsOn: 'endsOn' in decision ? decision.endsOn : null,
  terminationReasonId: 'terminationReasonId' in decision ? decision.terminationReasonId : null,
  reason: decision.reason,
  decisionReference: decision.decisionReference,
  letterReference: 'letterReference' in decision ? decision.letterReference : null,
});
