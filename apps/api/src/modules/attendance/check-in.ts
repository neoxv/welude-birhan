import { HttpStatus, Inject, Injectable } from '@nestjs/common';
import type { Access } from '@wbssms/shared/access';
import type {
  CheckedIn,
  CheckInByName,
  CheckInReason,
  ScanResult,
  Session,
} from '@wbssms/shared/attendance';
import { requireAccess, type User } from '../../platform/access.ts';
import { ApiError } from '../../platform/api-error.ts';
import { Clock } from '../../platform/clock.ts';
import { CardCodes } from '../cards/index.ts';
import { People, type PersonOnDay } from '../people/index.ts';
import { Thresholds } from '../settings/index.ts';
import { dayOf } from './attendees.ts';
import { Records } from './records.ts';
import { Sessions } from './sessions.ts';

/** Whether someone is in the register for themselves, and not only as the relative of another. */
const isRegistered = ({ isLearner, memberNumber }: PersonOnDay): boolean =>
  isLearner || memberNumber !== null;

/** Why someone cannot be checked in, as a refusal for a check-in by name. */
const objections = {
  not_registered: () =>
    new ApiError(
      HttpStatus.CONFLICT,
      'attendance.not_registered',
      'This person is neither a Learner nor a Member',
    ),
  member_terminated: () =>
    new ApiError(
      HttpStatus.CONFLICT,
      'attendance.member_terminated',
      'The Membership was terminated on the day of the Session',
    ),
};

/** How an operator knows who has come. */
type Recognised = { method: 'name'; reason: CheckInReason } | { method: 'card'; reason: null };

interface Operator {
  user: User;
  access: Access;
}

/** The one way in which someone is recorded as having come to a Session. */
@Injectable()
export class CheckIn {
  constructor(
    @Inject(Clock) private readonly clock: Clock,
    @Inject(Thresholds) private readonly thresholds: Thresholds,
    @Inject(Sessions) private readonly sessions: Sessions,
    @Inject(People) private readonly people: People,
    @Inject(CardCodes) private readonly cardCodes: CardCodes,
    @Inject(Records) private readonly records: Records,
  ) {}

  /** Checks in someone whom the operator has found. A repeat answers with the first record. */
  async byName(
    sessionId: string,
    { personId, reason }: CheckInByName,
    operator: Operator,
  ): Promise<CheckedIn> {
    return this.sessions.whileOpen(sessionId, operator.access, async (session) => {
      const person = await this.#meet(personId, session, operator);
      if (!person) {
        throw new ApiError(
          HttpStatus.NOT_FOUND,
          'people.person_not_found',
          'There is no such person',
        );
      }
      const objection = await this.#objectionTo(person);
      if (objection) throw objections[objection]();
      return this.#record(session, person, { method: 'name', reason }, operator);
    });
  }

  /**
   * Checks in the owner of a card. Never log what was scanned: it is all that a copy of the card
   * needs. Whether a card has been cancelled is asked now, everything else about its owner on the
   * day of the Session.
   */
  async byCard(sessionId: string, scanned: string, operator: Operator): Promise<ScanResult> {
    return this.sessions.whileOpen(sessionId, operator.access, async (session) => {
      const code = await this.cardCodes.find(scanned);
      // Before anything is said about the card, because that would be about its owner.
      const person = code && (await this.#meet(code.personId, session, operator));
      if (!person) return { outcome: 'refused', reason: 'card_unknown', person: null };
      const reason = code.cancelledAt ? 'card_cancelled' : await this.#objectionTo(person);
      if (reason) return { outcome: 'refused', reason, person };
      const checkedIn = await this.#record(
        session,
        person,
        { method: 'card', reason: null },
        operator,
      );
      return { outcome: 'checked_in', ...checkedIn };
    });
  }

  /**
   * The person as they were on the day of the Session. Refuses someone limited to a Section who may
   * not check them in, who must not learn who else exists, as in `people.requireFor`.
   */
  async #meet(
    personId: string,
    session: Session,
    { access }: Operator,
  ): Promise<PersonOnDay | undefined> {
    const person = (await this.people.byIds([personId], dayOf(session))).get(personId);
    requireAccess(access, 'sessions.run', {
      sectionId: person?.sectionId ?? null,
      ...(person && { personId }),
    });
    return person;
  }

  /** Why someone cannot be checked in, however they are recognised. */
  async #objectionTo(person: PersonOnDay): Promise<keyof typeof objections | undefined> {
    if (!isRegistered(person) && !(await this.#isRegisteredToday(person.id))) {
      return 'not_registered';
    }
    return person.status === 'terminated' ? 'member_terminated' : undefined;
  }

  async #record(
    session: Session,
    person: PersonOnDay,
    { method, reason }: Recognised,
    { user }: Operator,
  ): Promise<CheckedIn> {
    const now = this.clock.now();
    const added = await this.records.add({
      ...{ sessionId: session.id, personId: person.id, method, reason },
      status: (await this.#isLate(session, now)) ? 'late' : 'present',
      recordedAt: now,
      recordedBy: user.id,
      recordedByUsername: user.username,
    });
    return { person, ...added, isSuspended: person.status === 'suspended' };
  }

  /** For someone who was registered after midnight, during a Session that began the day before. */
  async #isRegisteredToday(personId: string): Promise<boolean> {
    const today = (await this.people.byIds([personId])).get(personId);
    return today !== undefined && isRegistered(today);
  }

  /** Someone who comes when the grace period ends is still in time. */
  async #isLate({ startsAt }: Session, now: Date): Promise<boolean> {
    const { lateGraceMinutes } = await this.thresholds.current();
    return now.getTime() > new Date(startsAt).getTime() + lateGraceMinutes * 60_000;
  }
}
