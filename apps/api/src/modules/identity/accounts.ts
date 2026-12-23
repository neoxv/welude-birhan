import { randomBytes, randomUUID } from 'node:crypto';
import { HttpStatus, Inject, Injectable } from '@nestjs/common';
import { hash, verify } from '@node-rs/argon2';
import type { PasswordChange } from '@wbssms/shared/identity';
import { and, eq, gte, isNull, lte, or, sql } from 'drizzle-orm';
import { ApiError } from '../../platform/api-error.ts';
import { Clock } from '../../platform/clock.ts';
import type { Actor } from '../../platform/current-actor.ts';
import { Database } from '../../platform/database/database.ts';
import { AuditTrail, changesBetween, SENSITIVE } from '../audit/index.ts';
import { AccountProtection } from './account-protection.ts';
import { type AccountRow, lockAccount, userNotFound } from './account-row.ts';
import { Sessions } from './sessions.ts';
import { account, roleGrant } from './tables.ts';
import { type CodeRefusal, type SecondStep, TwoStep } from './two-step.ts';

@Injectable()
export class Accounts {
  /** Made with the same settings as real hashes, so that checking it takes as long. */
  private readonly unusableHash = hash(randomBytes(32));

  constructor(
    @Inject(Database) private readonly database: Database,
    @Inject(Clock) private readonly clock: Clock,
    @Inject(AuditTrail) private readonly audit: AuditTrail,
    @Inject(AccountProtection) private readonly protection: AccountProtection,
    @Inject(Sessions) private readonly sessions: Sessions,
    @Inject(TwoStep) private readonly twoStep: TwoStep,
  ) {}

  /** Answers false, and changes nothing, if the system already has a System Administrator. */
  async createFirstSystemAdministrator(credentials: Credentials): Promise<boolean> {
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
      await this.database.connection.insert(roleGrant).values({
        id: randomUUID(),
        accountId,
        role: 'system_administrator',
        grantedAt: now,
        startsOn: this.clock.today(),
      });
      await this.audit.recordChange({
        action: 'identity.first_administrator_created',
        recordType: 'identity.account',
        recordId: accountId,
        changes: {
          ...changesBetween(null, { username: credentials.username }, { sensitive: [] }),
          password: SENSITIVE,
        },
      });
      return true;
    });
  }

  /**
   * For the command that whoever runs the server uses when no System Administrator can sign in.
   * Answers false, and changes nothing, if the username is not that of an active one.
   */
  async restoreSystemAdministrator({ username, password }: Credentials): Promise<boolean> {
    const today = this.clock.today();
    return this.database.transaction(async () => {
      const [found] = await this.database.connection
        .select({ id: account.id })
        .from(account)
        .innerJoin(roleGrant, eq(roleGrant.accountId, account.id))
        .where(
          and(
            eq(account.username, username),
            isNull(account.deactivatedAt),
            eq(roleGrant.role, 'system_administrator'),
            isNull(roleGrant.withdrawnAt),
            lte(roleGrant.startsOn, today),
            or(isNull(roleGrant.endsOn), gte(roleGrant.endsOn, today)),
          ),
        );
      if (!found) return false;
      await this.resetPassword(found.id, password);
      await this.twoStep.reset(found.id);
      return true;
    });
  }

  /**
   * Compares the password with the stored one, which is slow on purpose. It decides nothing: hand
   * the result to `admit`, in the transaction that starts the session.
   */
  async checkPassword({ username, password }: Credentials): Promise<CheckedPassword> {
    const [found] = await this.database.connection
      .select({ id: account.id, passwordHash: account.passwordHash })
      .from(account)
      .where(eq(account.username, username));
    // Always check a password, or the quick answer would reveal that the username is unknown.
    const matches = await verify(found?.passwordHash ?? (await this.unusableHash), password);
    return { found, password, matches };
  }

  /**
   * Decides about an attempt to sign in, and counts it if it failed. Attempts on one account are
   * judged one after another, however many arrive at once, and none after the account has locked.
   * The account stays as it is until the transaction ends, so start the session in the same one.
   */
  async admit(checked: CheckedPassword, code: string | undefined): Promise<Admitted> {
    if (!checked.found) return this.#refuse('unknown_username');
    const row = await lockAccount(this.database, checked.found.id);
    if (row.lockedAt) return this.#refuse('locked', row);
    if (!(await this.#isRight(row, checked))) {
      await this.#refuse('wrong_password', row);
      await this.#countFailure(row);
      return { refused: 'wrong_password' };
    }
    if (row.deactivatedAt) return this.#refuse('deactivated', row);
    let secondStep: SecondStep | undefined;
    if (row.twoStepSecret) {
      // Neither a failure nor a success: a right password alone must not clear the count.
      if (code === undefined) {
        // Logged because someone other than the user may have the password.
        await this.audit.recordEvent({
          action: 'identity.code_asked',
          recordType: 'identity.account',
          recordId: row.id,
        });
        return { refused: 'no_code' };
      }
      const answer = await this.twoStep.accept(row, code);
      if (answer === 'wrong_code' || answer === 'codes_unreadable') {
        await this.#refuse(answer, row);
        if (answer === 'wrong_code') await this.#countFailure(row);
        return { refused: answer };
      }
      secondStep = answer;
    }
    if (row.failedAttempts > 0) await this.#update(row.id, { failedAttempts: 0 });
    return { user: { id: row.id, username: row.username }, secondStep };
  }

  /**
   * Does something that would let whoever sits at the computer keep the account, after making sure
   * with the password that it is the user. The account is locked until it is done, so no reset can
   * come in between. A wrong password counts as a failed attempt.
   */
  async withPassword<T>(id: string, password: string, work: () => Promise<T>): Promise<T> {
    const [found] = await this.database.connection
      .select({ id: account.id, passwordHash: account.passwordHash })
      .from(account)
      .where(eq(account.id, id));
    if (!found) throw userNotFound();
    const matches = await verify(found.passwordHash, password);
    const outcome = await this.database.transaction(async () => {
      const row = await lockAccount(this.database, id);
      if (row.lockedAt) return { refused: 'locked' };
      if (await this.#isRight(row, { found, password, matches })) return { result: await work() };
      await this.#countFailure(row);
      return { refused: 'wrong' };
    });
    if (outcome.refused === undefined) return outcome.result;
    // Thrown only now, because an error inside the transaction would undo the count.
    if (outcome.refused === 'locked') {
      throw new ApiError(HttpStatus.CONFLICT, 'identity.account_locked', 'The account is locked');
    }
    throw new ApiError(HttpStatus.BAD_REQUEST, 'identity.wrong_password', 'The password is wrong');
  }

  /** Changes the user's own password. Only the session of `token` stays open. */
  async changePassword(
    id: string,
    { currentPassword, newPassword }: PasswordChange,
    token: string | undefined,
  ): Promise<void> {
    const passwordHash = await hash(newPassword);
    await this.withPassword(id, currentPassword, async () => {
      await this.#update(id, { passwordHash });
      await this.sessions.endAllOf(id, { except: token });
      await this.audit.recordChange({
        action: 'identity.password_changed',
        recordType: 'identity.account',
        recordId: id,
        changes: { password: SENSITIVE },
      });
    });
  }

  /** Gives a user another password, for when they forgot theirs. This unlocks the account too. */
  async resetPassword(id: string, password: string): Promise<void> {
    const passwordHash = await hash(password);
    await this.database.transaction(async () => {
      await lockAccount(this.database, id);
      await this.#update(id, { passwordHash });
      await this.sessions.endAllOf(id);
      await this.audit.recordChange({
        action: 'identity.password_reset',
        recordType: 'identity.account',
        recordId: id,
        changes: { password: SENSITIVE },
      });
      await this.unlock(id);
    });
  }

  /** Lets a user try again after too many failed attempts. */
  async unlock(id: string): Promise<void> {
    await this.database.transaction(async () => {
      const { lockedAt } = await lockAccount(this.database, id);
      await this.#update(id, { failedAttempts: 0, lockedAt: null });
      if (!lockedAt) return;
      await this.audit.recordChange({
        action: 'identity.account_unlocked',
        recordType: 'identity.account',
        recordId: id,
        changes: changesBetween({ locked: true }, { locked: false }, { sensitive: [] }),
      });
    });
  }

  /** What was found out before the account was locked holds only if the password is still the same. */
  #isRight(row: AccountRow, { found, password, matches }: CheckedPassword): Promise<boolean> {
    if (row.passwordHash === found?.passwordHash) return Promise.resolve(matches);
    return verify(row.passwordHash, password);
  }

  async #countFailure({ id, failedAttempts }: AccountRow): Promise<void> {
    const attempts = failedAttempts + 1;
    const locks = attempts >= (await this.protection.failedAttemptLimit());
    await this.#update(id, {
      failedAttempts: attempts,
      ...(locks && { lockedAt: this.clock.now() }),
    });
    if (!locks) return;
    await this.audit.recordChange({
      action: 'identity.account_locked',
      recordType: 'identity.account',
      recordId: id,
      changes: changesBetween({ locked: false }, { locked: true }, { sensitive: [] }),
    });
  }

  async #refuse(refused: Refusal, row?: AccountRow): Promise<{ refused: Refusal }> {
    await this.audit.recordEvent({
      action: 'identity.sign_in_failed',
      // An unknown username is not kept: it is sometimes a password typed in the wrong field.
      ...(row && { recordType: 'identity.account', recordId: row.id }),
      details: { reason: refused },
    });
    return { refused };
  }

  async #update(id: string, change: Partial<AccountRow>): Promise<void> {
    await this.database.connection.update(account).set(change).where(eq(account.id, id));
  }
}

interface Credentials {
  username: string;
  password: string;
}

interface CheckedPassword {
  found: Pick<AccountRow, 'id' | 'passwordHash'> | undefined;
  password: string;
  matches: boolean;
}

/** For the audit log. The person signing in may learn only about the code, see SessionController. */
type Refusal = 'unknown_username' | 'wrong_password' | 'locked' | 'deactivated' | CodeRefusal;

type Admitted =
  { user: Actor; secondStep: SecondStep | undefined } | { refused: Refusal | 'no_code' };
