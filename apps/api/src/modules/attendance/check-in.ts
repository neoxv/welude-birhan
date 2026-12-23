import { HttpStatus, Inject, Injectable } from '@nestjs/common';
import type { Access } from '@wbssms/shared/access';
import type { CheckedIn, CheckInReason, Session } from '@wbssms/shared/attendance';
import { requireAccess, type User } from '../../platform/access.ts';
import { ApiError } from '../../platform/api-error.ts';
import { Clock } from '../../platform/clock.ts';
import { Thresholds } from '../settings/index.ts';
import { Attendees, dayOf } from './attendees.ts';
import { Records } from './records.ts';
import { Sessions } from './sessions.ts';

/** How an operator knows who has come. */
export interface Recognised {
  personId: string;
  method: 'name';
  reason: CheckInReason;
}

/** The one way in which someone is recorded as having come to a Session. */
@Injectable()
export class CheckIn {
  constructor(
    @Inject(Clock) private readonly clock: Clock,
    @Inject(Thresholds) private readonly thresholds: Thresholds,
    @Inject(Sessions) private readonly sessions: Sessions,
    @Inject(Attendees) private readonly attendees: Attendees,
    @Inject(Records) private readonly records: Records,
  ) {}

  /** Records that someone has come, now. A repeat answers with the first record and adds nothing. */
  async checkIn(
    sessionId: string,
    { personId, method, reason }: Recognised,
    operator: { user: User; access: Access },
  ): Promise<CheckedIn> {
    return this.sessions.whileOpen(sessionId, operator.access, async (session) => {
      const person = (await this.attendees.byIds([personId], dayOf(session))).get(personId);
      // Someone limited to a Section must not learn who else exists, as in `people.requireFor`.
      requireAccess(operator.access, 'sessions.run', {
        sectionId: person?.sectionId ?? null,
        ...(person && { personId }),
      });
      if (!person) {
        throw new ApiError(
          HttpStatus.NOT_FOUND,
          'people.person_not_found',
          'There is no such person',
        );
      }
      const now = this.clock.now();
      const added = await this.records.add({
        ...{ sessionId, personId, method, reason },
        status: (await this.#isLate(session, now)) ? 'late' : 'present',
        recordedAt: now,
        recordedBy: operator.user.id,
        recordedByUsername: operator.user.username,
      });
      return { person, ...added };
    });
  }

  /** Someone who comes when the grace period ends is still in time. */
  async #isLate({ startsAt }: Session, now: Date): Promise<boolean> {
    const { lateGraceMinutes } = await this.thresholds.current();
    return now.getTime() > new Date(startsAt).getTime() + lateGraceMinutes * 60_000;
  }
}
