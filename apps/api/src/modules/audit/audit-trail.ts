import { randomUUID } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import { Clock } from '../../platform/clock.ts';
import { CurrentActor } from '../../platform/current-actor.ts';
import { Database } from '../../platform/database/database.ts';
import type { Changes, Json } from './changes.ts';
import { entry } from './tables.ts';

type Name = `${string}.${string}`;

export interface AuditEvent {
  /** `<area>.<what_happened>`. Its text is at `<area>:audit.<what_happened>`. */
  action: Name;
  /** `recordType` is `<area>.<kind>`, whose text is at `<area>:records.<kind>`. */
  recordType?: Name;
  recordId?: string;
  /** The Person it is about, whenever there is one, also if the record is something else. */
  personId?: string | undefined;
  /** What else an Auditor needs, such as the filters of an export. Never a sensitive value. */
  details?: Record<string, Json>;
}

export interface AuditChange extends AuditEvent {
  recordType: Name;
  recordId: string;
  /** Made with `changesBetween`. */
  changes?: Changes;
}

/** Writes entries that nobody can change or delete. The user and the time are added by themselves. */
@Injectable()
export class AuditTrail {
  constructor(
    @Inject(Database) private readonly database: Database,
    @Inject(Clock) private readonly clock: Clock,
    @Inject(CurrentActor) private readonly actor: CurrentActor,
  ) {}

  /**
   * Records a change to data. Call it in the transaction that makes the change, so that both are
   * saved or neither is; anywhere else it throws.
   */
  async recordChange(change: AuditChange): Promise<void> {
    await this.recordChanges([change]);
  }

  /** The same for many at once, such as one for each person, which is much faster than one by one. */
  async recordChanges(changes: readonly AuditChange[]): Promise<void> {
    if (!this.database.inTransaction) {
      throw new Error(`Record ${changes[0]?.action} in the transaction that makes the change`);
    }
    await this.#write(changes);
  }

  /**
   * Records something that changed no data: a view of sensitive details, an export, a refusal.
   * Wait for it before answering, so that nobody sees what was not logged.
   */
  async recordEvent(event: AuditEvent): Promise<void> {
    await this.recordEvents([event]);
  }

  /** The same for many at once. */
  async recordEvents(events: readonly AuditEvent[]): Promise<void> {
    await this.#write(events);
  }

  async #write(entries: readonly (AuditEvent & { changes?: Changes })[]) {
    const actor = this.actor.get();
    const rows = entries.map(({ details = {}, changes = {}, ...what }) => ({
      ...what,
      id: randomUUID(),
      recordedAt: this.clock.now(),
      actorId: actor?.id ?? null,
      actorUsername: actor?.username ?? null,
      changes,
      details,
    }));
    for (let start = 0; start < rows.length; start += ROWS_AT_ONCE) {
      await this.database.connection.insert(entry).values(rows.slice(start, start + ROWS_AT_ONCE));
    }
  }
}

/** PostgreSQL takes at most 65,535 values in one statement. */
const ROWS_AT_ONCE = 1_000;
