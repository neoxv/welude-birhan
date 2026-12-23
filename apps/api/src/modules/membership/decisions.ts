import { randomUUID } from 'node:crypto';
import { HttpStatus, Inject, Injectable } from '@nestjs/common';
import type { Access } from '@wbssms/shared/access';
import type { IsoDate } from '@wbssms/shared/calendar';
import type {
  CategoryDecision,
  NewDecision,
  PossibleDecisions,
  StatusDecision,
} from '@wbssms/shared/decisions';
import { Category, Status } from '@wbssms/shared/standing';
import { NoAccess, type User } from '../../platform/access.ts';
import { ApiError } from '../../platform/api-error.ts';
import { Clock } from '../../platform/clock.ts';
import { Database } from '../../platform/database/database.ts';
import { placeFor } from '../../platform/database/periods.ts';
import { AuditTrail, changesBetween } from '../audit/index.ts';
import { LinkedPeople } from '../identity/index.ts';
import { People, type PersonOnDay, SectionMoves } from '../people/index.ts';
import { Lists, Sections } from '../settings/index.ts';
import {
  type Moment,
  objectionToSpecialRegular,
  objectionToStatus,
  regularDaysBefore,
  statusesDecided,
  yearsOf,
} from './decision-rules.ts';
import { Memberships } from './memberships.ts';
import { Periods } from './periods.ts';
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
    const moment = membershipId ? await this.#moment(membershipId, on) : undefined;
    const section = await this.sectionMoves.placeOn(person, on);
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
    };
    return {
      blockedBy,
      ...(blockedBy ? { statuses: [], categories: [], sections: [] } : decisions),
      earliest: {
        status: moment?.status.earliest ?? null,
        category: moment?.category.earliest ?? null,
        section: section.earliest ?? null,
      },
      replaces: {
        status: moment?.status.replaces ?? null,
        category: moment?.category.replaces ?? null,
        section: section.replaces ?? null,
      },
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
      if (decision.kind === 'section') await this.sectionMoves.move(person, decision);
      else await this.#recordForMembership(person, decision);
    });
  }

  async #recordForMembership(
    person: PersonOnDay,
    decision: StatusDecision | CategoryDecision,
  ): Promise<void> {
    const membershipId = await this.memberships.idOf(person.id);
    if (!membershipId) {
      throw new ApiError(HttpStatus.CONFLICT, 'membership.not_a_member', 'This is not a Member');
    }
    const moment = await this.#moment(membershipId, decision.startsOn);
    const objection =
      decision.kind === 'status'
        ? objectionToStatus(decision.status, moment)
        : objectionToSpecialRegular(moment);
    if (objection) throw objection;
    if (decision.kind === 'status') await this.#requireEvidence(decision);

    const decisionId = randomUUID();
    const said = contentsOf(decision);
    await this.database.connection
      .insert(decisionTable)
      .values({ ...said, id: decisionId, membershipId, recordedAt: this.clock.now() });
    const source = { decisionId };
    if (decision.kind === 'status') {
      const statuses = statusesDecided(decision, moment.category.present!.category);
      await this.periods.setStatuses(membershipId, statuses, source);
    } else {
      await this.periods.setCategory(membershipId, decision, source);
    }
    await this.audit.recordChange({
      action: 'membership.decision_recorded',
      recordType: 'membership.decision',
      recordId: decisionId,
      personId: person.id,
      // Auditors may see neither the standing of a person nor why it changed.
      changes: changesBetween(null, said, { sensitive: 'all' }),
    });
  }

  /** What the papers must say. */
  async #requireEvidence(decision: StatusDecision): Promise<void> {
    if ('endsOn' in decision && decision.endsOn && decision.endsOn < decision.startsOn) {
      throw new ApiError(
        HttpStatus.BAD_REQUEST,
        'membership.ends_before_start',
        'The last day is before the first',
        [{ path: 'endsOn', message: 'must not be before the first day' }],
      );
    }
    if (decision.status !== 'terminated') return;
    const { terminationReasonId, decisionReference, letterReference } = decision;
    const { code } = await this.lists.require('termination_reasons', terminationReasonId);
    const missing = [
      ...(code !== 'death' && code !== 'withdrawal' && !decisionReference
        ? ['decisionReference']
        : []),
      ...(code === 'transfer_out' && !letterReference ? ['letterReference'] : []),
    ];
    if (missing.length === 0) return;
    throw new ApiError(
      HttpStatus.BAD_REQUEST,
      'membership.reference_needed',
      'The Membership cannot end for this reason without the reference',
      missing.map((path) => ({ path, message: 'is needed for this reason' })),
    );
  }

  async #moment(membershipId: string, day: IsoDate): Promise<Moment> {
    const today = this.clock.today();
    const statuses = await this.periods.statuses(membershipId);
    const categories = await this.periods.categories(membershipId);
    return {
      day,
      status: placeFor(statuses, day, today),
      category: placeFor(categories, day, today),
      regular: { days: regularDaysBefore(day, categories, statuses) },
    };
  }
}

type Said = Omit<typeof decisionTable.$inferSelect, 'id' | 'membershipId' | 'recordedAt'>;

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
