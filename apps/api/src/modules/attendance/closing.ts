import { Inject, Injectable } from '@nestjs/common';
import type { Access } from '@wbssms/shared/access';
import type { User } from '../../platform/access.ts';
import { Clock } from '../../platform/clock.ts';
import { Database } from '../../platform/database/database.ts';
import { AuditTrail } from '../audit/index.ts';
import { Attendees, ifMissing } from './attendees.ts';
import { Records } from './records.ts';
import { type FoundSession, Sessions } from './sessions.ts';

/** Ends a Session and records who was missing. */
@Injectable()
export class Closing {
  constructor(
    @Inject(Database) private readonly database: Database,
    @Inject(Clock) private readonly clock: Clock,
    @Inject(AuditTrail) private readonly audit: AuditTrail,
    @Inject(Sessions) private readonly sessions: Sessions,
    @Inject(Attendees) private readonly attendees: Attendees,
    @Inject(Records) private readonly records: Records,
  ) {}

  /**
   * Closes an open Session, also long after it. Everyone is judged by the day of the Session, and
   * what is stored about them now is what stays: who was expected, their Section, and what they were.
   */
  async close(id: string, { user, access }: { user: User; access: Access }): Promise<FoundSession> {
    return this.database.transaction(async () => {
      // From here on, check-ins and others who close it wait, and are then refused.
      const session = await this.sessions.close(id, access);
      const people = await this.attendees.everyoneAt(session);
      await this.records.complete(
        session.id,
        people.map(({ person, isExpected }) => ({
          ...{ personId: person.id, sectionId: person.sectionId, isExpected },
          ifMissing: ifMissing(person, session.program),
        })),
        {
          recordedAt: this.clock.now(),
          recordedBy: user.id,
          recordedByUsername: user.username,
        },
      );
      // Not one entry for each person: that would tell an Auditor who did not come.
      await this.audit.recordChange({
        action: 'attendance.session_closed',
        recordType: 'attendance.session',
        recordId: id,
      });
      return session;
    });
  }
}
