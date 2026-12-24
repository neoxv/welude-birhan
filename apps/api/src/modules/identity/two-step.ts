import { createHash, randomUUID } from 'node:crypto';
import { HttpStatus, Inject, Injectable, Logger } from '@nestjs/common';
import type { Role, TwoStepSetup, TwoStepState } from '@wbssms/shared/identity';
import { and, eq, isNull } from 'drizzle-orm';
import { Secret, TOTP } from 'otpauth';
import { ApiError } from '../../platform/api-error.ts';
import { Clock } from '../../platform/clock.ts';
import { Database } from '../../platform/database/database.ts';
import { CannotDecrypt, Encryption } from '../../platform/encryption.ts';
import { AuditTrail, changesBetween, SENSITIVE } from '../audit/index.ts';
import { AccountProtection } from './account-protection.ts';
import { type AccountRow, lockAccount } from './account-row.ts';
import { Sessions } from './sessions.ts';
import { account, recoveryCode } from './tables.ts';

/** The name that the authenticator app shows beside the username. */
const ISSUER = 'Welude Birhan';
const RECOVERY_CODES = 10;
const CODE_SECONDS = 30;

/**
 * Two-step sign-in: a code from an authenticator app as well as the password. Someone without the
 * app uses a recovery code. Someone without either needs a System Administrator (`reset`), and the
 * last System Administrator needs whoever runs the server (`commands/restore-access.ts`).
 */
@Injectable()
export class TwoStep {
  readonly #logger = new Logger(TwoStep.name);

  constructor(
    @Inject(Database) private readonly database: Database,
    @Inject(Clock) private readonly clock: Clock,
    @Inject(Encryption) private readonly encryption: Encryption,
    @Inject(AccountProtection) private readonly protection: AccountProtection,
    @Inject(Sessions) private readonly sessions: Sessions,
    @Inject(AuditTrail) private readonly audit: AuditTrail,
  ) {}

  async state(user: { id: string; roles: Role[] }): Promise<TwoStepState> {
    const [found] = await this.database.connection
      .select({ secret: account.twoStepSecret })
      .from(account)
      .where(eq(account.id, user.id));
    return {
      on: !!found?.secret,
      required: this.protection.needsTwoStep(user.roles),
      recoveryCodesLeft: await this.database.connection.$count(recoveryCode, unspent(user.id)),
    };
  }

  /** Makes a new secret for the user's app. Nothing depends on it until `turnOn`. */
  async begin(user: { id: string; username: string }): Promise<TwoStepSetup> {
    const secret = new Secret({ size: 20 });
    await this.#update(user.id, { twoStepNewSecret: this.#encrypt(user.id, secret.base32) });
    const uri = new TOTP({ issuer: ISSUER, label: user.username, secret }).toString();
    return { secret: secret.base32, uri };
  }

  /**
   * Turns on what `begin` prepared, also in place of an app that the user had before. Call it with
   * `Accounts.withPassword`. Only the session of `token` stays open. Answers with new recovery codes.
   */
  async turnOn(id: string, code: string, token: string | undefined): Promise<string[]> {
    return this.database.transaction(async () => {
      const row = await lockAccount(this.database, id);
      if (!row.twoStepNewSecret) {
        throw new ApiError(
          HttpStatus.CONFLICT,
          'identity.two_step_not_begun',
          'There is no new secret to turn on',
        );
      }
      const counter = this.#counterOf(this.#decrypt(id, row.twoStepNewSecret), digitsOf(code));
      if (counter === undefined) {
        throw new ApiError(
          HttpStatus.BAD_REQUEST,
          'identity.invalid_code',
          'This is not the code for the new secret',
        );
      }
      await this.#update(id, {
        twoStepSecret: row.twoStepNewSecret,
        twoStepNewSecret: null,
        twoStepLastCounter: counter,
      });
      const codes = await this.#replaceRecoveryCodes(id);
      await this.sessions.endAllOf(id, { except: token });
      await this.audit.recordChange({
        action: row.twoStepSecret ? 'identity.two_step_moved' : 'identity.two_step_turned_on',
        recordType: 'identity.account',
        recordId: id,
        changes: {
          ...changesBetween({ twoStep: !!row.twoStepSecret }, { twoStep: true }, { sensitive: [] }),
          authenticator: SENSITIVE,
          recoveryCodes: SENSITIVE,
        },
      });
      return codes;
    });
  }

  /** For the user's own account. Call it with `Accounts.withPassword`. */
  async turnOff(user: { id: string; roles: Role[] }): Promise<void> {
    if (this.protection.needsTwoStep(user.roles)) {
      throw new ApiError(
        HttpStatus.CONFLICT,
        'identity.two_step_needed',
        'System Administrators cannot turn it off',
      );
    }
    await this.#clear(user.id, 'identity.two_step_turned_off');
  }

  /**
   * For someone who lost both the phone and the recovery codes. It ends their sessions. A System
   * Administrator has to set it up again before anything else.
   */
  async reset(id: string): Promise<void> {
    await this.database.transaction(async () => {
      if (await this.#clear(id, 'identity.two_step_reset')) await this.sessions.endAllOf(id);
    });
  }

  /** Replaces all recovery codes, also those not used yet. Call it with `Accounts.withPassword`. */
  async renewRecoveryCodes(id: string): Promise<string[]> {
    return this.database.transaction(async () => {
      const { twoStepSecret } = await lockAccount(this.database, id);
      if (!twoStepSecret) {
        throw new ApiError(HttpStatus.CONFLICT, 'identity.two_step_off', 'It is not turned on');
      }
      const codes = await this.#replaceRecoveryCodes(id);
      await this.audit.recordChange({
        action: 'identity.recovery_codes_renewed',
        recordType: 'identity.account',
        recordId: id,
        changes: { recoveryCodes: SENSITIVE },
      });
      return codes;
    });
  }

  /**
   * Accepts a code from the app or a recovery code, each only once, and tells which it was. The
   * account must be locked, so that the same code cannot be used twice at the same moment. Without
   * the right encryption key, codes from the app cannot be checked, but recovery codes still work.
   */
  async accept(row: AccountRow, code: string): Promise<SecondStep | CodeRefusal> {
    if (!row.twoStepSecret) throw new Error('This account has no two-step sign-in');
    const digits = digitsOf(code);
    if (/^\d{6}$/.test(digits)) {
      let secret: string;
      try {
        secret = this.#decrypt(row.id, row.twoStepSecret);
      } catch (error) {
        if (!(error instanceof CannotDecrypt)) throw error;
        this.#logger.error(error);
        return 'codes_unreadable';
      }
      const counter = this.#counterOf(secret, digits);
      if (counter === undefined || counter <= (row.twoStepLastCounter ?? 0)) return 'wrong_code';
      await this.#update(row.id, { twoStepLastCounter: counter });
      return 'app';
    }
    const spent = await this.database.connection
      .update(recoveryCode)
      .set({ spentAt: this.clock.now() })
      .where(and(unspent(row.id), eq(recoveryCode.codeHash, hashRecoveryCode(code))))
      .returning({ id: recoveryCode.id });
    return spent.length > 0 ? 'recovery_code' : 'wrong_code';
  }

  /** Answers whether there was anything to turn off. */
  async #clear(
    id: string,
    action: 'identity.two_step_turned_off' | 'identity.two_step_reset',
  ): Promise<boolean> {
    return this.database.transaction(async () => {
      const { twoStepSecret } = await lockAccount(this.database, id);
      await this.#update(id, {
        twoStepSecret: null,
        twoStepNewSecret: null,
        twoStepLastCounter: null,
      });
      if (!twoStepSecret) return false;
      await this.#spendRecoveryCodes(id);
      await this.audit.recordChange({
        action,
        recordType: 'identity.account',
        recordId: id,
        changes: changesBetween({ twoStep: true }, { twoStep: false }, { sensitive: [] }),
      });
      return true;
    });
  }

  async #replaceRecoveryCodes(accountId: string): Promise<string[]> {
    await this.#spendRecoveryCodes(accountId);
    // 80 random bits each, written in letters and digits that cannot be mistaken for one another.
    const codes = Array.from({ length: RECOVERY_CODES }, () => new Secret({ size: 10 }).base32);
    await this.database.connection.insert(recoveryCode).values(
      codes.map((code) => ({
        id: randomUUID(),
        accountId,
        codeHash: hashRecoveryCode(code),
        createdAt: this.clock.now(),
      })),
    );
    return codes.map((code) => code.replace(/(.{4})(?=.)/g, '$1-'));
  }

  async #spendRecoveryCodes(accountId: string): Promise<void> {
    await this.database.connection
      .update(recoveryCode)
      .set({ spentAt: this.clock.now() })
      .where(unspent(accountId));
  }

  /**
   * The half minute, counted from 1970, whose code this is, or undefined if it is not the present
   * one or a neighbour: the phone's clock may be a little off, and typing takes time.
   */
  #counterOf(secret: string, code: string): number | undefined {
    const totp = new TOTP({ secret: Secret.fromBase32(secret), period: CODE_SECONDS });
    const timestamp = this.clock.now().getTime();
    const delta = totp.validate({ token: code, timestamp, window: 1 });
    return delta === null ? undefined : totp.counter({ timestamp }) + delta;
  }

  #encrypt(id: string, secret: string): string {
    return this.encryption.encrypt(secret, `identity.two_step_secret:${id}`);
  }

  #decrypt(id: string, stored: string): string {
    return this.encryption.decrypt(stored, `identity.two_step_secret:${id}`);
  }

  async #update(id: string, change: Partial<AccountRow>): Promise<void> {
    await this.database.connection.update(account).set(change).where(eq(account.id, id));
  }
}

/** How a user passed the second step. */
export type SecondStep = 'app' | 'recovery_code';

/** Why a code was not accepted. `codes_unreadable` is the fault of the server and not of the user. */
export type CodeRefusal = 'wrong_code' | 'codes_unreadable';

const unspent = (accountId: string) =>
  and(eq(recoveryCode.accountId, accountId), isNull(recoveryCode.spentAt));

/** Apps show `123 456`. */
const digitsOf = (code: string) => code.replace(/\s/g, '');

/** Accepts small letters, and spaces or hyphens anywhere, as people copy it from paper. */
function hashRecoveryCode(code: string): Buffer {
  const written = code.toUpperCase().replace(/[^A-Z0-9]/g, '');
  return createHash('sha256').update(written).digest();
}
