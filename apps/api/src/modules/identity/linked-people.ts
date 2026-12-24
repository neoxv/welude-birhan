import { randomUUID } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import type { Permission } from '@wbssms/shared/access';
import type { LinkedPerson } from '@wbssms/shared/identity';
import { and, eq, gte, inArray, isNull, or } from 'drizzle-orm';
import { OwnRecord } from '../../platform/access.ts';
import { Clock } from '../../platform/clock.ts';
import { CurrentActor } from '../../platform/current-actor.ts';
import { Database } from '../../platform/database/database.ts';
import { AuditTrail } from '../audit/index.ts';
import { People } from '../people/index.ts';
import { lockAccount } from './account-row.ts';
import { linkedPerson, roleGrant } from './tables.ts';

/** Which Person each user is. So the system knows when someone acts on their own record. */
@Injectable()
export class LinkedPeople {
  constructor(
    @Inject(Database) private readonly database: Database,
    @Inject(Clock) private readonly clock: Clock,
    @Inject(AuditTrail) private readonly audit: AuditTrail,
    @Inject(People) private readonly people: People,
    @Inject(CurrentActor) private readonly actor: CurrentActor,
  ) {}

  /** The Person of each of these accounts that has one. */
  async byAccount(accountIds: readonly string[]): Promise<Map<string, LinkedPerson>> {
    if (accountIds.length === 0) return new Map();
    const links = await this.database.connection
      .select({ accountId: linkedPerson.accountId, personId: linkedPerson.personId })
      .from(linkedPerson)
      .where(and(inArray(linkedPerson.accountId, [...accountIds]), isNull(linkedPerson.endedAt)));
    const people = await this.people.stillThere(links.map(({ personId }) => personId));
    return new Map(links.map(({ accountId, personId }) => [accountId, people.get(personId)!]));
  }

  /** Says which Person the user of an account is, or with null that nobody knows. */
  async link(accountId: string, personId: string | null): Promise<void> {
    await this.database.transaction(async () => {
      await lockAccount(this.database, accountId);
      if (personId) {
        await this.people.holdOffMerges();
        await this.people.require(personId);
      }
      const [present] = await this.database.connection
        .select({ id: linkedPerson.id, personId: linkedPerson.personId })
        .from(linkedPerson)
        .where(and(eq(linkedPerson.accountId, accountId), isNull(linkedPerson.endedAt)));
      if ((present?.personId ?? null) === personId) return;
      if (present) {
        await this.database.connection
          .update(linkedPerson)
          .set({ endedAt: this.clock.now() })
          .where(eq(linkedPerson.id, present.id));
        await this.#log('unlinked', accountId, present.personId);
      }
      if (!personId) return;
      await this.database.connection
        .insert(linkedPerson)
        .values({ id: randomUUID(), accountId, personId, linkedAt: this.clock.now() });
      await this.#log('linked', accountId, personId);
    });
  }

  /**
   * Why this user must not decide about this Person, or null if they may. A user has to be known
   * before they decide about anyone: an account without a Person could be that of the very person it
   * is about. A link that has ended still counts, or taking it away would open the way.
   */
  async objectionToDeciding(
    accountId: string,
    personId: string,
  ): Promise<'own_record' | 'user_unknown' | null> {
    const links = await this.database.connection
      .select({ personId: linkedPerson.personId, endedAt: linkedPerson.endedAt })
      .from(linkedPerson)
      .where(eq(linkedPerson.accountId, accountId));
    if (links.some((link) => link.personId === personId)) return 'own_record';
    return links.some(({ endedAt }) => endedAt === null) ? null : 'user_unknown';
  }

  /** Everyone whom this user is, or was ever said to be. */
  async everyPersonOf(accountId: string): Promise<Set<string>> {
    const links = await this.database.connection
      .select({ personId: linkedPerson.personId })
      .from(linkedPerson)
      .where(eq(linkedPerson.accountId, accountId));
    return new Set(links.map(({ personId }) => personId));
  }

  /** Everyone whom the user of this request is, or was ever said to be. */
  async own(): Promise<Set<string>> {
    const user = this.actor.get();
    return user ? this.everyPersonOf(user.id) : new Set();
  }

  /**
   * Refuses what officers do for others and nobody may do for themselves, such as filing a Form.
   * Unlike a decision, an account that is linked to nobody may do it.
   */
  async requireSomeoneElse(personId: string, permission: Permission): Promise<void> {
    if ((await this.own()).has(personId)) throw new OwnRecord(permission, personId);
  }

  /** Logs that the record a user was linked to was joined with another one. */
  async logMove(accountId: string, from: string, to: string): Promise<void> {
    await this.#log('unlinked', accountId, from);
    await this.#log('linked', accountId, to);
  }

  /**
   * An HR Head can decide about anyone but the people they were linked to. So whoever changes that is
   * easy to find in the log: it has actions of its own, also if the role is still to begin.
   */
  async #log(what: 'linked' | 'unlinked', accountId: string, personId: string): Promise<void> {
    const [headship] = await this.database.connection
      .select({ id: roleGrant.id })
      .from(roleGrant)
      .where(
        and(
          eq(roleGrant.accountId, accountId),
          eq(roleGrant.role, 'hr_head'),
          isNull(roleGrant.withdrawnAt),
          or(isNull(roleGrant.endsOn), gte(roleGrant.endsOn, this.clock.today())),
        ),
      )
      .limit(1);
    const isLinked = what === 'linked';
    await this.audit.recordChange({
      action: headship
        ? isLinked
          ? 'identity.hr_head_linked'
          : 'identity.hr_head_unlinked'
        : isLinked
          ? 'identity.person_linked'
          : 'identity.person_unlinked',
      recordType: 'identity.account',
      recordId: accountId,
      personId,
      changes: {},
    });
  }
}
