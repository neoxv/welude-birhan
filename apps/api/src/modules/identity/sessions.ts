import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import type { CurrentSession } from '@wbssms/shared/identity';
import { and, eq, isNull } from 'drizzle-orm';
import { Clock } from '../../platform/clock.ts';
import { Database } from '../../platform/database/database.ts';
import { account, roleGrant, session } from './tables.ts';

/** Sessions live in the database. The browser holds only a random token that leads to one. */
@Injectable()
export class Sessions {
  constructor(
    @Inject(Database) private readonly database: Database,
    @Inject(Clock) private readonly clock: Clock,
  ) {}

  async start(accountId: string): Promise<string> {
    const token = randomBytes(32).toString('base64url');
    await this.database.connection.insert(session).values({
      id: randomUUID(),
      accountId,
      tokenHash: hashToken(token),
      signedInAt: this.clock.now(),
    });
    return token;
  }

  async find(token: string): Promise<CurrentSession | undefined> {
    const rows = await this.database.connection
      .select({
        id: account.id,
        username: account.username,
        language: account.language,
        calendar: account.calendar,
        signedInAt: session.signedInAt,
        role: roleGrant.role,
      })
      .from(session)
      .innerJoin(account, eq(account.id, session.accountId))
      .leftJoin(roleGrant, eq(roleGrant.accountId, account.id))
      .where(and(eq(session.tokenHash, hashToken(token)), isNull(session.endedAt)));
    const [first] = rows;
    if (!first) return undefined;
    const roles = new Set(rows.flatMap(({ role }) => role ?? []));
    return {
      user: {
        id: first.id,
        username: first.username,
        roles: [...roles],
        preferences: { language: first.language, calendar: first.calendar },
      },
      signedInAt: first.signedInAt.toISOString(),
      today: this.clock.today(),
    };
  }

  /** From now on the token opens nothing, wherever a copy of it may be. */
  async end(token: string): Promise<void> {
    await this.database.connection
      .update(session)
      .set({ endedAt: this.clock.now() })
      .where(and(eq(session.tokenHash, hashToken(token)), isNull(session.endedAt)));
  }
}

function hashToken(token: string): Buffer {
  return createHash('sha256').update(token).digest();
}
