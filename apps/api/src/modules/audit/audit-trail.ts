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

  /** The same for any number of changes, in one query. */
  async recordChanges(changes: AuditChange[]): Promise<void> {
    if (changes.length === 0) return;
    if (!this.database.inTransaction) {
      throw new Error(`Record ${changes[0]!.action} in the transaction that makes the change`);
    }
    await this.#write(changes);
  }

  /**
   * Records something that changed no data: a view of sensitive details, an export, a refusal.
   * Wait for it before answering, so that nobody sees what was not logged.
   */
  async recordEvent(event: AuditEvent): Promise<void> {
    await this.#write([event]);
  }

  async #write(entries: (AuditEvent & { changes?: Changes })[]) {
    const actor = this.actor.get();
    await this.database.connection.insert(entry).values(
      entries.map(({ details = {}, changes = {}, ...what }) => ({
        ...what,
        id: randomUUID(),
        recordedAt: this.clock.now(),
        actorId: actor?.id ?? null,
        actorUsername: actor?.username ?? null,
        changes,
        details,
      })),
    );
  }
}
