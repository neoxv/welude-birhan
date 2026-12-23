import { randomUUID } from 'node:crypto';
import { HttpStatus, Inject, Injectable } from '@nestjs/common';
import { hash } from '@node-rs/argon2';
import { sectionScopeOf } from '@wbssms/shared/access';
import type { NewGrant, NewUser, RoleGrant, UserAccount } from '@wbssms/shared/identity';
import { and, eq, gte, inArray, isNull, lte, or, type SQL, sql } from 'drizzle-orm';
import { ApiError } from '../../platform/api-error.ts';
import { Clock } from '../../platform/clock.ts';
import { Database } from '../../platform/database/database.ts';
import { AuditTrail, changesBetween, RecordNames, SENSITIVE } from '../audit/index.ts';
import { Sections } from '../settings/index.ts';
import { Sessions } from './sessions.ts';
import { account, roleGrant } from './tables.ts';

/** The accounts of the staff and the roles they hold, as a System Administrator manages them. */
@Injectable()
export class Users {
  constructor(
    @Inject(Database) private readonly database: Database,
    @Inject(Clock) private readonly clock: Clock,
    @Inject(Sessions) private readonly sessions: Sessions,
    @Inject(Sections) private readonly sections: Sections,
    @Inject(AuditTrail) private readonly audit: AuditTrail,
    @Inject(RecordNames) names: RecordNames,
  ) {
    names.register('identity.account', { namesOf: (ids) => this.#usernamesOf(ids) });
  }

  list(): Promise<UserAccount[]> {
    return this.#select();
  }

  async find(id: string): Promise<UserAccount> {
    const [user] = await this.#select(eq(account.id, id));
    if (!user) throw userNotFound();
    return user;
  }

  async create({ username, password }: NewUser): Promise<UserAccount> {
    const id = randomUUID();
    const passwordHash = await hash(password);
    return this.database.transaction(async () => {
      const [created] = await this.database.connection
        .insert(account)
        .values({ id, username, passwordHash, createdAt: this.clock.now() })
        .onConflictDoNothing({ target: account.username })
        .returning({ id: account.id });
      if (!created) {
        throw new ApiError(HttpStatus.CONFLICT, 'identity.username_taken', 'The username is taken');
      }
      await this.audit.recordChange({
        action: 'identity.account_created',
        recordType: 'identity.account',
        recordId: id,
        changes: {
          ...changesBetween(null, { username }, { sensitive: [] }),
          password: SENSITIVE,
        },
      });
      return this.find(id);
    });
  }

  async setActive(id: string, active: boolean): Promise<UserAccount> {
    return this.database.transaction(async () => {
      if (!active) await this.#lockAdministrators();
      const before = await this.#lock(id);
      if (before.active === active) return this.find(id);

      await this.database.connection
        .update(account)
        .set({ deactivatedAt: active ? null : this.clock.now() })
        .where(eq(account.id, id));
      if (!active) {
        await this.#requireAdministrator();
        await this.sessions.endAllOf(id);
      }
      await this.audit.recordChange({
        action: active ? 'identity.account_activated' : 'identity.account_deactivated',
        recordType: 'identity.account',
        recordId: id,
        changes: changesBetween({ active: before.active }, { active }, { sensitive: [] }),
      });
      return this.find(id);
    });
  }

  async grant(
    accountId: string,
    { role, startsOn = this.clock.today(), ...optional }: NewGrant,
  ): Promise<UserAccount> {
    const { sectionId = null, endsOn = null } = optional;
    const scope = sectionScopeOf[role];
    if (scope === 'required' && !sectionId) {
      throw new ApiError(
        HttpStatus.BAD_REQUEST,
        'identity.section_required',
        'This role needs a Section',
      );
    }
    if (scope === 'none' && sectionId) {
      throw new ApiError(
        HttpStatus.BAD_REQUEST,
        'identity.section_not_possible',
        'This role is always for the whole school',
      );
    }
    if (endsOn && endsOn < startsOn) {
      throw new ApiError(
        HttpStatus.BAD_REQUEST,
        'identity.ends_before_start',
        'The last day is before the first',
      );
    }

    return this.database.transaction(async () => {
      await this.#lock(accountId);
      if (sectionId) await this.sections.require(sectionId);
      const sameTime = await this.database.connection.$count(
        roleGrant,
        and(
          eq(roleGrant.accountId, accountId),
          eq(roleGrant.role, role),
          sectionId ? eq(roleGrant.sectionId, sectionId) : isNull(roleGrant.sectionId),
          isNull(roleGrant.withdrawnAt),
          endsOn ? lte(roleGrant.startsOn, endsOn) : undefined,
          or(isNull(roleGrant.endsOn), gte(roleGrant.endsOn, startsOn)),
        ),
      );
      if (sameTime > 0) {
        throw new ApiError(
          HttpStatus.CONFLICT,
          'identity.role_already_granted',
          'The user already has this role at that time',
        );
      }

      const granted = { role, sectionId, startsOn, endsOn };
      const id = randomUUID();
      await this.database.connection
        .insert(roleGrant)
        .values({ ...granted, id, accountId, grantedAt: this.clock.now() });
      await this.sessions.endAllOf(accountId);
      await this.audit.recordChange({
        action: 'identity.role_granted',
        recordType: 'identity.account',
        recordId: accountId,
        changes: changesBetween(null, granted, { sensitive: [] }),
        details: { grantId: id },
      });
      return this.find(accountId);
    });
  }

  async withdraw(accountId: string, grantId: string): Promise<void> {
    await this.database.transaction(async () => {
      await this.#lockAdministrators();
      await this.#lock(accountId);
      const [withdrawn] = await this.database.connection
        .update(roleGrant)
        .set({ withdrawnAt: this.clock.now() })
        .where(
          and(
            eq(roleGrant.id, grantId),
            eq(roleGrant.accountId, accountId),
            isNull(roleGrant.withdrawnAt),
          ),
        )
        .returning(grantColumns);
      if (!withdrawn) {
        throw new ApiError(
          HttpStatus.NOT_FOUND,
          'identity.grant_not_found',
          'The user does not have this grant',
        );
      }
      if (withdrawn.role === 'system_administrator') await this.#requireAdministrator();
      await this.sessions.endAllOf(accountId);
      const { id, ...grant } = withdrawn;
      await this.audit.recordChange({
        action: 'identity.role_withdrawn',
        recordType: 'identity.account',
        recordId: accountId,
        changes: changesBetween(grant, null, { sensitive: [] }),
        details: { grantId: id },
      });
    });
  }

  async #usernamesOf(ids: string[]): Promise<Map<string, string>> {
    const found = await this.database.connection
      .select({ id: account.id, username: account.username })
      .from(account)
      .where(inArray(account.id, ids));
    return new Map(found.map(({ id, username }) => [id, username]));
  }

  async #select(where?: SQL): Promise<UserAccount[]> {
    const rows = await this.database.connection
      .select({ account, grant: grantColumns })
      .from(account)
      .leftJoin(
        roleGrant,
        and(
          eq(roleGrant.accountId, account.id),
          isNull(roleGrant.withdrawnAt),
          or(isNull(roleGrant.endsOn), gte(roleGrant.endsOn, this.clock.today())),
        ),
      )
      .where(where)
      .orderBy(account.username, roleGrant.startsOn, roleGrant.grantedAt, roleGrant.id);
    const users = new Map<string, UserAccount>();
    for (const { account: found, grant } of rows) {
      const user = users.get(found.id) ?? {
        id: found.id,
        username: found.username,
        active: !found.deactivatedAt,
        createdAt: found.createdAt.toISOString(),
        grants: [],
      };
      if (grant) user.grants.push(grant);
      users.set(found.id, user);
    }
    return [...users.values()];
  }

  /** Makes other changes to the same account wait until this transaction ends. */
  async #lock(id: string): Promise<{ active: boolean }> {
    const [found] = await this.database.connection
      .select({ deactivatedAt: account.deactivatedAt })
      .from(account)
      .where(eq(account.id, id))
      .for('update');
    if (!found) throw userNotFound();
    return { active: !found.deactivatedAt };
  }

  /** Changes that could leave no System Administrator wait for each other. Lock this first. */
  async #lockAdministrators(): Promise<void> {
    await this.database.connection.execute(
      sql`SELECT pg_advisory_xact_lock(hashtext('identity.last_system_administrator'))`,
    );
  }

  /** Refuses a change after which nobody could manage accounts, now or once a grant has ended. */
  async #requireAdministrator(): Promise<void> {
    const [remaining] = await this.database.connection
      .select({ id: account.id })
      .from(roleGrant)
      .innerJoin(account, eq(account.id, roleGrant.accountId))
      .where(
        and(
          eq(roleGrant.role, 'system_administrator'),
          isNull(roleGrant.withdrawnAt),
          isNull(roleGrant.endsOn),
          lte(roleGrant.startsOn, this.clock.today()),
          isNull(account.deactivatedAt),
        ),
      )
      .limit(1);
    if (!remaining) {
      throw new ApiError(
        HttpStatus.CONFLICT,
        'identity.last_administrator',
        'Nobody else is a System Administrator without an end date',
      );
    }
  }
}

const grantColumns = {
  id: roleGrant.id,
  role: roleGrant.role,
  sectionId: roleGrant.sectionId,
  startsOn: roleGrant.startsOn,
  endsOn: roleGrant.endsOn,
} satisfies Record<keyof RoleGrant, unknown>;

const userNotFound = () =>
  new ApiError(HttpStatus.NOT_FOUND, 'identity.user_not_found', 'There is no such user');
