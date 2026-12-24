import { randomUUID } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import type { Access } from '@wbssms/shared/access';
import type { NewDeparture, Return } from '@wbssms/shared/departures';
import type { User } from '../../platform/access.ts';
import { Database } from '../../platform/database/database.ts';
import { AuditTrail, SENSITIVE } from '../audit/index.ts';
import { LinkedPeople } from '../identity/index.ts';
import { Departures, People, type PersonOnDay } from '../people/index.ts';

interface Officer {
  access: Access;
  user: User;
}

/** Lets an HR Officer record that Learners have left, died or come back, but never of themselves. */
@Injectable()
export class LearnerDepartures {
  constructor(
    @Inject(Database) private readonly database: Database,
    @Inject(AuditTrail) private readonly audit: AuditTrail,
    @Inject(People) private readonly people: People,
    @Inject(LinkedPeople) private readonly linkedPeople: LinkedPeople,
    @Inject(Departures) private readonly departures: Departures,
  ) {}

  record(personId: string, said: NewDeparture, officer: Officer): Promise<void> {
    return this.#change(personId, officer, (person) =>
      this.departures.record(person, said, officer.user.id),
    );
  }

  comeBack(personId: string, said: Return, officer: Officer): Promise<void> {
    return this.#change(personId, officer, () =>
      this.departures.comeBack(personId, said, officer.user.id),
    );
  }

  takeBack(personId: string, reason: string, officer: Officer): Promise<void> {
    return this.#change(personId, officer, () =>
      this.departures.takeBack(personId, reason, officer.user.id),
    );
  }

  async #change(
    personId: string,
    { access }: Officer,
    change: (person: PersonOnDay) => Promise<void>,
  ): Promise<void> {
    await this.database.transaction(async () => {
      await this.people.lock(personId);
      const person = await this.people.requireFor(access, 'departures.record', personId);
      await this.linkedPeople.requireSomeoneElse(personId, 'departures.record');
      await change(person);
      await this.audit.recordChange({
        // As for every decision, and with an id that leads nowhere: Auditors may not know who left.
        action: 'membership.decision_recorded',
        recordType: 'membership.decision',
        recordId: randomUUID(),
        personId,
        changes: { decision: SENSITIVE },
      });
    });
  }
}
