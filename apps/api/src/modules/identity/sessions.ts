import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import type { CurrentSession } from '@wbssms/shared/identity';
import { and, eq, gte, isNull, lte, ne, or } from 'drizzle-orm';
import { Clock } from '../../platform/clock.ts';
import { Database } from '../../platform/database/database.ts';
import { AccountProtection } from './account-protection.ts';
import { account, roleGrant, session } from './tables.ts';

/** Sessions live in the database. The browser holds only a random token that leads to one. */
@Injectable()
export class Sessions {
  constructor(
    @Inject(Database) private readonly database: Database,
    @Inject(Clock) private readonly clock: Clock,
    @Inject(AccountProtection) private readonly protection: AccountProtection,
  ) {}

  /** Call it in a transaction that holds the account, see `lockAccount`. */
  async start(accountId: string): Promise<string> {
    const now = this.clock.now();
    const token = randomBytes(32).toString('base64url');
    await this.database.connection.insert(session).values({
      id: randomUUID(),
      accountId,
      tokenHash: hashToken(token),
      signedInAt: now,
      lastActiveAt: now,
    });
    return token;
  }

  async find(token: string): Promise<CurrentSession | undefined> {
    const today = this.clock.today();
    const rows = await this.database.connection
      .select({
        id: account.id,
        username: account.username,
        language: account.language,
        calendar: account.calendar,
        signedInAt: session.signedInAt,
        grant: {
          id: roleGrant.id,
          role: roleGrant.role,
          sectionId: roleGrant.sectionId,
          startsOn: roleGrant.startsOn,
          endsOn: roleGrant.endsOn,
        },
      })
      .from(session)
      .innerJoin(account, eq(account.id, session.accountId))
      .leftJoin(
        roleGrant,
        and(
          eq(roleGrant.accountId, account.id),
          isNull(roleGrant.withdrawnAt),
          lte(roleGrant.startsOn, today),
          or(isNull(roleGrant.endsOn), gte(roleGrant.endsOn, today)),
        ),
      )
      .where(
        and(
          eq(session.tokenHash, hashToken(token)),
          isNull(session.endedAt),
          isNull(account.deactivatedAt),
        ),
      )
      .orderBy(roleGrant.grantedAt, roleGrant.id);
    const [first] = rows;
    if (!first) return undefined;
    const grants = rows.flatMap(({ grant }) => grant ?? []);
    const roles = [...new Set(grants.map(({ role }) => role))];
    return {
      user: {
        id: first.id,
        username: first.username,
        roles: roles,
        grants,
        preferences: { language: first.language, calendar: first.calendar },
      },
      signedInAt: first.signedInAt.toISOString(),
      idleMinutes: await this.protection.idleMinutes(),
      mustSetUpTwoStep: false,
      today: this.clock.today(),
    };
  }

  /**
   * From now on the token opens nothing, wherever a copy of it may be. Answers with the account
   * whose session it was, or undefined if there was none.
   */
  async end(token: string): Promise<string | undefined> {
    const [ended] = await this.database.connection
      .update(session)
      .set({ endedAt: this.clock.now() })
      .where(and(eq(session.tokenHash, hashToken(token)), isNull(session.endedAt)))
      .returning({ accountId: session.accountId });
    return ended?.accountId;
  }

  /** `except` is the token of a session that stays open. */
  async endAllOf(accountId: string, { except }: { except?: string | undefined } = {}) {
    await this.database.connection
      .update(session)
      .set({ endedAt: this.clock.now() })
      .where(
        and(
          eq(session.accountId, accountId),
          isNull(session.endedAt),
          except ? ne(session.tokenHash, hashToken(except)) : undefined,
        ),
      );
  }
}

function hashToken(token: string): Buffer {
  return createHash('sha256').update(token).digest();
}
