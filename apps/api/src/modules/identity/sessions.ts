import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import type { CurrentSession } from '@wbssms/shared/identity';
import { and, eq, gte, isNull, lt, lte, ne, or } from 'drizzle-orm';
import { Clock } from '../../platform/clock.ts';
import { Database } from '../../platform/database/database.ts';
import { AccountProtection } from './account-protection.ts';
import { account, roleGrant, session } from './tables.ts';

/** Activity is saved when it is this many milliseconds newer, to spare the database some writes. */
const WORTH_SAVING = 5000;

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

  /**
   * The session that the token opens, or `'idle'` if it ended because the user did nothing for too
   * long. `idleSeconds` is how long ago the user last did something, as far as the browser knows.
   */
  async find(
    token: string,
    { idleSeconds = 0 } = {},
  ): Promise<CurrentSession | 'idle' | undefined> {
    const today = this.clock.today();
    const rows = await this.database.connection
      .select({
        id: account.id,
        username: account.username,
        language: account.language,
        calendar: account.calendar,
        twoStepSecret: account.twoStepSecret,
        signedInAt: session.signedInAt,
        lastActiveAt: session.lastActiveAt,
        endedIdle: session.endedIdle,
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
          or(isNull(session.endedAt), session.endedIdle),
          isNull(account.deactivatedAt),
        ),
      )
      .orderBy(roleGrant.grantedAt, roleGrant.id);
    const [first] = rows;
    if (!first) return undefined;
    if (first.endedIdle) return 'idle';
    const idleMinutes = await this.protection.idleMinutes();
    const now = this.clock.now().getTime();
    if (now - first.lastActiveAt.getTime() >= idleMinutes * 60_000) {
      if (await this.#endIdle(token, first.lastActiveAt)) return 'idle';
      // Meanwhile another request has shown that the user is there, or has ended the session.
      return this.find(token, { idleSeconds });
    }
    const activeAt = new Date(now - idleSeconds * 1000);
    if (activeAt.getTime() - first.lastActiveAt.getTime() >= WORTH_SAVING) {
      await this.#noteActivity(token, activeAt);
    }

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
      idleMinutes,
      mustSetUpTwoStep: !first.twoStepSecret && this.protection.needsTwoStep(roles),
      today: this.clock.today(),
    };
  }

  /** Answers false if the session is no longer as it was when it was read. */
  async #endIdle(token: string, lastActiveAt: Date): Promise<boolean> {
    const ended = await this.database.connection
      .update(session)
      .set({ endedAt: this.clock.now(), endedIdle: true })
      .where(
        and(
          eq(session.tokenHash, hashToken(token)),
          eq(session.lastActiveAt, lastActiveAt),
          isNull(session.endedAt),
        ),
      )
      .returning({ id: session.id });
    return ended.length > 0;
  }

  async #noteActivity(token: string, activeAt: Date): Promise<void> {
    await this.database.connection
      .update(session)
      .set({ lastActiveAt: activeAt })
      .where(
        and(
          eq(session.tokenHash, hashToken(token)),
          lt(session.lastActiveAt, activeAt),
          isNull(session.endedAt),
        ),
      );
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
