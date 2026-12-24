import { HttpStatus, Inject, Injectable, Logger } from '@nestjs/common';
import type {
  RecordedSpiritualDetails,
  SpiritualDetails as Details,
  SpiritualDetailsChange,
} from '@wbssms/shared/editing';
import { desc, eq, sql } from 'drizzle-orm';
import { ApiError } from '../../platform/api-error.ts';
import { Clock } from '../../platform/clock.ts';
import { CurrentActor } from '../../platform/current-actor.ts';
import { Database } from '../../platform/database/database.ts';
import { CannotDecrypt, Encryption } from '../../platform/encryption.ts';
import { AuditTrail, changesBetween } from '../audit/index.ts';
import { Lists } from '../settings/index.ts';
import { People } from './people.ts';
import {
  type FieldChange,
  fieldChanges,
  madeNow,
  type MergeMade,
  notKept,
  requireReason,
  requireSameVersion,
} from './record-change.ts';
import { spiritualChange, spiritualDetails } from './tables.ts';

interface PastChange {
  reason: string | null;
  changes: FieldChange<keyof Details>[];
}

const NOTHING: Details = { confessorFather: null, repentanceStatusId: null };
const presentPlace = (personId: string) => `people.spiritual_details:${personId}`;
const pastPlace = (changeId: string) => `people.spiritual_change:${changeId}`;

/** In bytes. More than the longest change can take, with a reason of 300 letters and two names. */
const PADDED_LENGTH = 2048;

/**
 * The spiritual details of people, encrypted, with what they were before. They are apart from the
 * other details in every way, so that nothing else can show them, or that they changed.
 */
@Injectable()
export class SpiritualDetails {
  readonly #logger = new Logger(SpiritualDetails.name);

  constructor(
    @Inject(Database) private readonly database: Database,
    @Inject(Clock) private readonly clock: Clock,
    @Inject(CurrentActor) private readonly actor: CurrentActor,
    @Inject(Encryption) private readonly encryption: Encryption,
    @Inject(AuditTrail) private readonly audit: AuditTrail,
    @Inject(Lists) private readonly lists: Lists,
    @Inject(People) private readonly people: People,
  ) {}

  /** Logs that the user sees them. Call it before answering with any of them, past ones too. */
  async recordView(personId: string): Promise<void> {
    await this.audit.recordEvent({
      action: 'spiritual.details_viewed',
      recordType: 'people.person',
      recordId: personId,
      personId,
    });
  }

  async of(personId: string): Promise<RecordedSpiritualDetails> {
    const [row] = await this.database.connection
      .select()
      .from(spiritualDetails)
      .where(eq(spiritualDetails.personId, personId));
    if (!row) return { version: 0, details: NOTHING };
    return {
      version: row.version,
      details: this.#open<Details>(row.encrypted, presentPlace(personId)),
    };
  }

  /** Saves everything or nothing: the changes, their history and the audit entry. */
  async save(
    personId: string,
    { version, reason, changes }: SpiritualDetailsChange,
  ): Promise<void> {
    await this.database.transaction(async () => {
      // The person is there to lock also while nothing is recorded yet.
      await this.people.lock(personId);
      const { version: present, details: before } = await this.of(personId);
      requireSameVersion(version, present);
      const after = { ...before, ...changes };
      const changed = fieldChanges(before, after);
      if (changed.length === 0) return;

      requireReason(changed, reason);
      if (after.repentanceStatusId) {
        await this.lists.require(
          'repentance_statuses',
          after.repentanceStatusId,
          before.repentanceStatusId,
        );
      }
      await this.#store(personId, present, before, after, { reason, changes: changed });
    });
  }

  /**
   * Joins what two records of one person say, and gives the history of the one to the other. No
   * officer who joins records may see it, so nobody is asked: what the kept record says goes on, and
   * what only the other one says is added. Whatever else the other one says is in the history. Call it
   * in the transaction of the merge.
   */
  async join(keptId: string, mergedId: string, { id: mergeId, reason }: MergeMade): Promise<void> {
    const { version, details: before } = await this.of(keptId);
    const { details: other } = await this.of(mergedId);
    const after: Details = {
      confessorFather: before.confessorFather ?? other.confessorFather,
      repentanceStatusId: before.repentanceStatusId ?? other.repentanceStatusId,
    };
    await this.database.connection
      .update(spiritualChange)
      .set({ personId: keptId, mergeId: sql`coalesce(${spiritualChange.mergeId}, ${mergeId})` })
      .where(eq(spiritualChange.personId, mergedId));
    const changed = fieldChanges(before, after);
    if (changed.length > 0) {
      await this.#store(keptId, version, before, after, { reason, changes: changed });
    }
    const lost = notKept(other, after);
    if (lost.length > 0) await this.#remember(keptId, { reason, changes: lost }, mergeId);
  }

  /** Call it once the person is locked. */
  async #store(
    personId: string,
    version: number,
    before: Details,
    after: Details,
    past: PastChange,
  ): Promise<void> {
    const state = {
      version: version + 1,
      encrypted: this.#seal(after, presentPlace(personId)),
    };
    await this.database.connection
      .insert(spiritualDetails)
      .values({ personId, ...state })
      .onConflictDoUpdate({ target: spiritualDetails.personId, set: state });
    await this.#remember(personId, past);
    await this.audit.recordChange({
      action: 'spiritual.details_changed',
      recordType: 'people.person',
      recordId: personId,
      personId,
      changes: changesBetween(before, after, { sensitive: 'all' }),
    });
  }

  async #remember(personId: string, past: PastChange, mergeId: string | null = null) {
    const made = madeNow(personId, this.clock, this.actor, mergeId);
    await this.database.connection.insert(spiritualChange).values({
      ...made,
      encrypted: this.#seal(past, pastPlace(made.id)),
    });
  }

  /** Every save, the latest first. */
  async history(personId: string) {
    const rows = await this.database.connection
      .select()
      .from(spiritualChange)
      .where(eq(spiritualChange.personId, personId))
      .orderBy(desc(spiritualChange.sequence));
    return rows.map(({ id, changedAt, username, mergeId, encrypted }) => ({
      id,
      isOfOther: mergeId !== null,
      changedAt: changedAt.toISOString(),
      username,
      ...this.#open<PastChange>(encrypted, pastPlace(id)),
    }));
  }

  /**
   * Encryption does not hide how long a text is, which would tell what is recorded. So spaces fill
   * it up to the same length always. JSON ignores them, so older values without them can be read too.
   */
  #seal(value: Details | PastChange, place: string): string {
    const text = JSON.stringify(value);
    const spaces = ' '.repeat(Math.max(0, PADDED_LENGTH - Buffer.byteLength(text)));
    return this.encryption.encrypt(text + spaces, place);
  }

  #open<T>(encrypted: string, place: string): T {
    try {
      return JSON.parse(this.encryption.decrypt(encrypted, place)) as T;
    } catch (error) {
      if (!(error instanceof CannotDecrypt)) throw error;
      this.#logger.error(error);
      throw new ApiError(
        HttpStatus.INTERNAL_SERVER_ERROR,
        'spiritual.unreadable',
        'ENCRYPTION_KEY does not open what is recorded. The server log says more',
      );
    }
  }
}
