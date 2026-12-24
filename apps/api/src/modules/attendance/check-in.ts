import { Inject, Injectable } from '@nestjs/common';
import type { Access } from '@wbssms/shared/access';
import type {
  AttendanceRecord,
  CardRefusal,
  CheckedIn,
  CheckInByName,
  CheckInReason,
  ScanResult,
  Session,
} from '@wbssms/shared/attendance';
import type { User } from '../../platform/access.ts';
import { Clock } from '../../platform/clock.ts';
import { CardCodes } from '../cards/index.ts';
import type { PersonOnDay } from '../people/index.ts';
import { Thresholds } from '../settings/index.ts';
import { Admission } from './admission.ts';
import { Records } from './records.ts';
import { Sessions } from './sessions.ts';

/** How an operator knows who has come. */
type Recognised = { method: 'name'; reason: CheckInReason } | { method: 'card'; reason: null };

interface Operator {
  user: User;
  access: Access;
}

const refused = (
  reason: CardRefusal,
  person: PersonOnDay | null = null,
  record: AttendanceRecord | null = null,
): ScanResult => ({ outcome: 'refused', reason, person, record });

/** The one way in which someone is recorded as having come to a Session. */
@Injectable()
export class CheckIn {
  constructor(
    @Inject(Clock) private readonly clock: Clock,
    @Inject(Thresholds) private readonly thresholds: Thresholds,
    @Inject(Sessions) private readonly sessions: Sessions,
    @Inject(Admission) private readonly admission: Admission,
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
      await this.admission.requireAdmitted(person);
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
      if (!code) return refused('card_unknown');
      // Before anything is said about the card, because that would be about its owner.
      const person = await this.#meet(code.personId, session, operator);
      const reason = code.cancelledAt ? 'card_cancelled' : await this.admission.objectionTo(person);
      // The name search does not say either that someone is on record only as a relative.
      if (reason === 'not_registered') return refused(reason);
      if (reason) return refused(reason, person, await this.records.find(session.id, person.id));
      const checkedIn = await this.#record(
        session,
        person,
        { method: 'card', reason: null },
        operator,
      );
      return { outcome: 'checked_in', ...checkedIn };
    });
  }

  #meet(personId: string, session: Session, { access }: Operator): Promise<PersonOnDay> {
    return this.admission.requirePerson(personId, session, access, 'sessions.run');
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

  /** Someone who comes when the grace period ends is still in time. */
  async #isLate({ startsAt }: Session, now: Date): Promise<boolean> {
    const { lateGraceMinutes } = await this.thresholds.current();
    return now.getTime() > new Date(startsAt).getTime() + lateGraceMinutes * 60_000;
  }
}
