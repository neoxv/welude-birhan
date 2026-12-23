import { randomBytes, randomUUID } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import { hash, verify } from '@node-rs/argon2';
import { eq, sql } from 'drizzle-orm';
import { Clock } from '../../platform/clock.ts';
import { Database } from '../../platform/database/database.ts';
import { account, roleGrant } from './tables.ts';

@Injectable()
export class Accounts {
  /** Made with the same settings as real hashes, so that checking it takes as long. */
  private readonly unusableHash = hash(randomBytes(32));

  constructor(
    @Inject(Database) private readonly database: Database,
    @Inject(Clock) private readonly clock: Clock,
  ) {}

  /** Answers false, and changes nothing, if the system already has a System Administrator. */
  async createFirstSystemAdministrator(credentials: {
    username: string;
    password: string;
  }): Promise<boolean> {
    const accountId = randomUUID();
    const now = this.clock.now();
    return this.database.transaction(async () => {
      // Makes a second setup command wait here until the first has finished.
      await this.database.connection.execute(
        sql`SELECT pg_advisory_xact_lock(hashtext('identity.first_system_administrator'))`,
      );
      const existing = await this.database.connection.$count(
        roleGrant,
        eq(roleGrant.role, 'system_administrator'),
      );
      if (existing > 0) return false;

      await this.database.connection.insert(account).values({
        id: accountId,
        username: credentials.username,
        passwordHash: await hash(credentials.password),
        createdAt: now,
      });
      await this.database.connection
        .insert(roleGrant)
        .values({ id: randomUUID(), accountId, role: 'system_administrator', grantedAt: now });
      return true;
    });
  }

  /** Answers with the account's id if the username and password belong together. */
  async verify({ username, password }: { username: string; password: string }) {
    const [found] = await this.database.connection
      .select({ id: account.id, passwordHash: account.passwordHash })
      .from(account)
      .where(eq(account.username, username));
    // Always check a password, or the quick answer would reveal that the username is unknown.
    const matches = await verify(found?.passwordHash ?? (await this.unusableHash), password);
    return found && matches ? found.id : undefined;
  }
}
