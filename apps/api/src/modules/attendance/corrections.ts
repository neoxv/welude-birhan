import { HttpStatus, Inject, Injectable } from '@nestjs/common';
import type { Access } from '@wbssms/shared/access';
import type { FoundPeople, NewCorrection } from '@wbssms/shared/attendance';
import type { User } from '../../platform/access.ts';
import { ApiError } from '../../platform/api-error.ts';
import { LinkedPeople } from '../identity/index.ts';
import { Admission } from './admission.ts';
import { Attendees, ifMissing } from './attendees.ts';
import { Records } from './records.ts';
import { Sessions } from './sessions.ts';

/** Puts right what is recorded about a Session, from when it closes until it locks. */
@Injectable()
export class Corrections {
  constructor(
    @Inject(Sessions) private readonly sessions: Sessions,
    @Inject(Attendees) private readonly attendees: Attendees,
    @Inject(Admission) private readonly admission: Admission,
    @Inject(Records) private readonly records: Records,
    @Inject(LinkedPeople) private readonly linkedPeople: LinkedPeople,
  ) {}

  /**
   * Corrects what someone was at a Session. The officer says whether they came. What they are if
   * they did not follows from the day of the Session, as when it closed, but by the decisions that
   * are on record now: so a leave that was recorded too late can still excuse them.
   */
  async correct(
    sessionId: string,
    { personId, status, reason }: NewCorrection,
    { user, access }: { user: User; access: Access },
  ): Promise<void> {
    await this.sessions.whileCorrectable(sessionId, access, async (session) => {
      const person = await this.admission.requirePerson(
        personId,
        session,
        access,
        'attendance.correct',
      );
      await this.linkedPeople.requireSomeoneElse(person.id, 'attendance.correct');
      const before = (await this.records.of(sessionId)).get(person.id);
      const expected = ifMissing(person, session.program);
      if (status === 'present' || status === 'late') {
        // Whoever was let in or expected then can have come, whatever was decided since.
        if (!before?.status) await this.admission.requireAdmitted(person);
      } else if (status !== expected) {
        throw new ApiError(
          HttpStatus.CONFLICT,
          'attendance.not_by_standing',
          `Without having come, this person was ${expected ?? 'not expected'} that day`,
        );
      }
      if (status === (before?.status ?? null)) {
        throw new ApiError(
          HttpStatus.CONFLICT,
          'attendance.nothing_to_correct',
          'This is what is recorded already',
        );
      }
      await this.records.correct(
        before,
        {
          ...{ sessionId, personId: person.id, status, sectionId: person.sectionId },
          isExpected: expected !== null,
        },
        { reason, user },
      );
    });
  }

  /** The people with this name who could be added to the Session. */
  async search(sessionId: string, name: string, access: Access): Promise<FoundPeople> {
    return this.sessions.whileCorrectable(sessionId, access, (session) =>
      this.attendees.search(name, session, access, 'attendance.correct'),
    );
  }
}
