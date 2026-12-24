import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { HttpStatus, Inject, Injectable } from '@nestjs/common';
import { and, desc, eq, inArray, isNull, type SQL } from 'drizzle-orm';
import { ApiError } from '../../platform/api-error.ts';
import { Clock } from '../../platform/clock.ts';
import { Database } from '../../platform/database/database.ts';
import { Encryption } from '../../platform/encryption.ts';
import { AuditTrail } from '../audit/index.ts';
import { Newcomers } from '../people/index.ts';
import { code } from './tables.ts';

/** A code that is or was on somebody's card. */
export interface FoundCode {
  personId: string;
  /** Null as long as the code works. */
  cancelledAt: Date | null;
}

/**
 * The codes on Member Cards. A code belongs to a person, who has at most one that works and is printed,
 * and keeps it when they become a Member. If two records of a person were joined, the code of the
 * other works as well, as an extra one. What a QR code holds must never be logged or sent in an answer: it
 * leaves the system only on a printed card.
 */
@Injectable()
export class CardCodes {
  constructor(
    @Inject(Database) private readonly database: Database,
    @Inject(Clock) private readonly clock: Clock,
    @Inject(AuditTrail) private readonly audit: AuditTrail,
    @Inject(Encryption) private readonly encryption: Encryption,
    @Inject(Newcomers) newcomers: Newcomers,
  ) {
    newcomers.whenRegistered((personIds, options) => this.giveTo(personIds, options));
  }

  /** Whose code was scanned, and whether it still works. Undefined if it was never issued. */
  async find(scanned: string): Promise<FoundCode | undefined> {
    const [found] = await this.database.connection
      .select({ personId: code.personId, cancelledAt: code.cancelledAt })
      .from(code)
      .where(eq(code.tokenHash, hashOf(scanned)));
    return found;
  }

  /**
   * Gives a code to each of these people who has none that works. The caller must know that they are
   * Learners or Members. It joins the caller's transaction, and may take thousands of people. Without
   * `isLogged`, the caller logs it.
   */
  async giveTo(personIds: readonly string[], { isLogged } = { isLogged: true }): Promise<void> {
    await this.database.transaction(async () => {
      const present = await this.#active(personIds);
      // Always in the same order, so that two who give codes to the same people never each wait for
      // the other.
      const lacking = [...new Set(personIds)].filter((id) => !present.has(id)).sort();
      for (let start = 0; start < lacking.length; start += AT_ONCE) {
        const given = await this.database.connection
          .insert(code)
          .values(lacking.slice(start, start + AT_ONCE).map((personId) => this.#newCode(personId)))
          // Someone else may have been given one a moment ago.
          .onConflictDoNothing({ target: code.personId, where: worksAndIsPrinted })
          .returning({ id: code.id, personId: code.personId });
        if (!isLogged) continue;
        await this.audit.recordChanges(
          given.map(({ id, personId }) => ({
            action: 'cards.code_issued',
            recordType: 'cards.code',
            recordId: id,
            personId,
          })),
        );
      }
    });
  }

  /** How many codes of this person work beside the one that is printed. */
  async extraOf(personId: string): Promise<number> {
    const found = await this.database.connection
      .select({ id: code.id })
      .from(code)
      .where(and(eq(code.personId, personId), isNull(code.cancelledAt), eq(code.isExtra, true)));
    return found.length;
  }

  /** The latest code of each of these people who ever had one, which may be a cancelled one. */
  async latestOf(personIds: readonly string[]) {
    if (personIds.length === 0) return new Map<string, never>();
    const found = await this.database.connection
      .selectDistinctOn([code.personId], {
        id: code.id,
        personId: code.personId,
        issuedAt: code.issuedAt,
        cancelledAt: code.cancelledAt,
      })
      .from(code)
      .where(inArray(code.personId, [...personIds]))
      // One that works comes first, even if another was issued at the same moment.
      .orderBy(code.personId, desc(worksAndIsPrinted!), desc(code.issuedAt));
    return new Map(found.map((row) => [row.personId, row]));
  }

  /**
   * The codes that work, with what their QR codes hold. Only for printing. Until the caller's
   * transaction ends they cannot be cancelled, and one that is being cancelled is waited for and
   * left out, so that no card is printed with a code that has stopped.
   */
  async forPrinting(personIds: readonly string[]): Promise<Map<string, ActiveCode>> {
    const active = await this.#active(personIds, { lock: true });
    return new Map(
      [...active].map(([personId, { id, encryptedToken }]) => [
        personId,
        { id, token: this.encryption.decrypt(encryptedToken!, placeOf(id)) },
      ]),
    );
  }

  /**
   * Stops the code at once and for ever, and any extra one with it: nobody can tell which of the
   * cards was lost. Refuses if it is not the one that works for this person: a second officer with an
   * old page must not stop the new card that the first has just printed.
   */
  async cancel(personId: string, codeId: string): Promise<void> {
    await this.database.transaction(async () => {
      const stop = (which: SQL | undefined) =>
        this.database.connection
          .update(code)
          .set({ cancelledAt: this.clock.now(), encryptedToken: null })
          .where(and(eq(code.personId, personId), isNull(code.cancelledAt), which))
          .returning({ id: code.id });
      const cancelled = await stop(and(eq(code.id, codeId), eq(code.isExtra, false)));
      if (cancelled.length === 0) throw codeChanged();
      cancelled.push(...(await stop(eq(code.isExtra, true))));
      await this.audit.recordChanges(
        cancelled.map(({ id }) => ({
          action: 'cards.code_cancelled',
          recordType: 'cards.code',
          recordId: id,
          personId,
        })),
      );
    });
  }

  #newCode(personId: string): typeof code.$inferInsert {
    const id = randomUUID();
    const token = newToken();
    return {
      id,
      personId,
      tokenHash: hashOf(token),
      encryptedToken: this.encryption.encrypt(token, placeOf(id)),
      issuedAt: this.clock.now(),
    };
  }

  async #active(personIds: readonly string[], { lock = false } = {}) {
    if (personIds.length === 0) return new Map<string, never>();
    const query = this.database.connection
      .select({ id: code.id, personId: code.personId, encryptedToken: code.encryptedToken })
      .from(code)
      .where(and(inArray(code.personId, [...personIds]), worksAndIsPrinted));
    const found = await (lock ? query.for('share') : query);
    return new Map(found.map((row) => [row.personId, row]));
  }
}

/** A person has at most one of these, which the database ensures. */
const worksAndIsPrinted = and(isNull(code.cancelledAt), eq(code.isExtra, false));

/** Somebody else has cancelled the code a moment ago. */
export const codeChanged = () =>
  new ApiError(
    HttpStatus.CONFLICT,
    'cards.code_changed',
    'This is not the code that works for the person now',
  );

export interface ActiveCode {
  id: string;
  token: string;
}

/** How many codes one statement adds. PostgreSQL takes at most 65,535 values in one. */
const AT_ONCE = 1_000;

/** The place of a token for `Encryption`. A code that moves to another person stays readable. */
const placeOf = (codeId: string) => `cards.code:${codeId}`;

const hashOf = (token: string): Buffer => createHash('sha256').update(token).digest();

/**
 * 130 random bits. Capital letters and digits take less room in a QR code than other characters do,
 * which leaves more for correcting errors on a worn card.
 */
const ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
const newToken = (): string =>
  Array.from(randomBytes(26), (byte) => ALPHABET[byte % ALPHABET.length]).join('');
