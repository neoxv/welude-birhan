import pg from 'pg';
import { queryAsOwner } from './postgres.ts';
import type { TestSystem } from './system.ts';

export interface StoredEntry {
  recorded_at: Date;
  actor_id: string | null;
  actor_username: string | null;
  action: string;
  record_type: string | null;
  record_id: string | null;
  person_id: string | null;
  changes: Record<string, unknown>;
  details: Record<string, unknown>;
}

/** What the audit trail holds, oldest first, optionally of one action only. */
export async function auditEntries(system: TestSystem, action?: string): Promise<StoredEntry[]> {
  const entries = (await queryAsOwner(
    system.database,
    'SELECT * FROM audit.entry ORDER BY sequence',
  )) as StoredEntry[];
  return entries.filter((entry) => !action || entry.action === action);
}

/**
 * Lets `count` changes begin and stops them all just before they are saved, then lets them go on.
 * Changes that must not overlap are so sure to meet, which starting them together does not ensure.
 */
export async function whileChangesWait<T>(
  system: TestSystem,
  count: number,
  start: () => Promise<T>[],
): Promise<T[]> {
  const owner = new pg.Client({ connectionString: system.database.ownerUrl });
  await owner.connect();
  try {
    // Every change writes an audit entry before it is saved, and this makes that wait.
    await owner.query('BEGIN; LOCK TABLE audit.entry IN SHARE MODE');
    const changes = start();
    for (let waiting = 0; waiting < count;) {
      const { rows } = await owner.query<{ waiting: number }>(
        // Not pg_locks, where waiting for a row that another change holds names no database.
        `SELECT count(*)::int AS waiting FROM pg_stat_activity
         WHERE wait_event_type = 'Lock' AND datname = current_database()`,
      );
      waiting = rows[0]!.waiting;
    }
    await owner.query('COMMIT');
    return await Promise.all(changes);
  } finally {
    await owner.end();
  }
}
