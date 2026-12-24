import { Inject, Injectable } from '@nestjs/common';
import type { Access } from '@wbssms/shared/access';
import type { CheckedIn, EnteredPerson, FoundPeople } from '@wbssms/shared/attendance';
import type { User } from '../../platform/access.ts';
import { Clock } from '../../platform/clock.ts';
import { LinkedPeople } from '../identity/index.ts';
import { Admission } from './admission.ts';
import { Attendees } from './attendees.ts';
import { Records } from './records.ts';
import { Sessions } from './sessions.ts';

/**
 * Enters who came to a past Session from a paper list, once somebody has said why it was not done at
 * the door. Closing it then judges everyone else, as for any Session.
 */
@Injectable()
export class LaterEntry {
  constructor(
    @Inject(Clock) private readonly clock: Clock,
    @Inject(Sessions) private readonly sessions: Sessions,
    @Inject(Attendees) private readonly attendees: Attendees,
    @Inject(Admission) private readonly admission: Admission,
    @Inject(Records) private readonly records: Records,
    @Inject(LinkedPeople) private readonly linkedPeople: LinkedPeople,
  ) {}

  /** Records someone who is on the paper list. A repeat answers with the first record. */
  async enter(
    sessionId: string,
    { personId, status }: EnteredPerson,
    { user, access }: { user: User; access: Access },
  ): Promise<CheckedIn> {
    return this.sessions.whileEntering(sessionId, access, async (session) => {
      const person = await this.admission.requirePerson(
        personId,
        session,
        access,
        'attendance.correct',
      );
      await this.linkedPeople.requireSomeoneElse(person.id, 'attendance.correct');
      await this.admission.requireAdmitted(person);
      const added = await this.records.add({
        ...{ sessionId, personId: person.id, status, method: 'name', reason: 'paper_list' },
        ...{ recordedAt: this.clock.now(), recordedBy: user.id, recordedByUsername: user.username },
      });
      return { person, ...added, isSuspended: person.status === 'suspended' };
    });
  }

  /** The people with this name who can be entered. */
  async search(sessionId: string, name: string, access: Access): Promise<FoundPeople> {
    return this.sessions.whileEntering(sessionId, access, (session) =>
      this.attendees.search(name, session, access, 'attendance.correct'),
    );
  }
}
