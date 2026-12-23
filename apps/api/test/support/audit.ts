import { existsSync, readFileSync } from 'node:fs';
import pg from 'pg';
import { queryAsOwner, type TestDatabase } from './postgres.ts';
import type { TestSystem } from './system.ts';

export interface StoredEntry {
  id: string;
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
 * Where the order matters, let one follow: `[first(), waiting(1).then(second)]`.
 */
export async function whileChangesWait<T>(
  system: TestSystem,
  count: number,
  start: (waiting: (count: number) => Promise<void>) => Promise<T>[],
): Promise<T[]> {
  const owner = new pg.Client({ connectionString: system.database.ownerUrl });
  await owner.connect();
  try {
    // Every change writes an audit entry before it is saved, and this makes that wait.
    await owner.query('BEGIN; LOCK TABLE audit.entry IN SHARE MODE');
    const changes = start((expected) => untilWaiting(owner, expected));
    await untilWaiting(owner, count);
    await owner.query('COMMIT');
    return await Promise.all(changes);
  } finally {
    await owner.end();
  }
}

/** Until this many connections to the database are held up by a lock, of whatever kind. */
export async function untilWaiting(owner: pg.Client, count: number): Promise<void> {
  const deadline = performance.now() + 10_000;
  for (let waiting = 0; waiting < count;) {
    if (performance.now() > deadline) throw new Error(`Only ${waiting} of ${count} are waiting`);
    // Within a transaction, the view would otherwise go on showing what it did at first.
    await owner.query('SELECT pg_stat_clear_snapshot()');
    const { rows } = await owner.query<{ waiting: number }>(
      `SELECT count(*)::int AS waiting FROM pg_stat_activity
       WHERE datname = current_database() AND wait_event_type = 'Lock'`,
    );
    waiting = rows[0]!.waiting;
  }
}

/**
 * The texts that an Auditor would miss when reading this log, such as `identity:fields.username`.
 * Areas without a translation file are examples that exist only in tests.
 */
export async function missingAuditTexts(database: TestDatabase): Promise<string[]> {
  const used = (await queryAsOwner(
    database,
    `SELECT DISTINCT action, record_type, field FROM audit.entry LEFT JOIN LATERAL (
       SELECT jsonb_object_keys(changes) UNION ALL SELECT jsonb_object_keys(details)
     ) fields (field) ON true`,
  )) as { action: string; record_type: string | null; field: string | null }[];
  const keys = used.flatMap(({ action, record_type, field }) => {
    const [area, happened] = action.split('.');
    const [recordArea, kind] = record_type?.split('.') ?? [];
    return [
      [area, 'audit', happened],
      ...(kind ? [[recordArea, 'records', kind]] : []),
      ...(field ? [[area, 'fields', field]] : []),
    ] as [string, string, string][];
  });
  const missing = keys.filter(([area, group, name]) => {
    const file = new URL(`../../../../packages/shared/locales/en/${area}.json`, import.meta.url);
    if (!existsSync(file)) return false;
    const texts = JSON.parse(readFileSync(file, 'utf8')) as Record<string, object | undefined>;
    return !Object.hasOwn(texts[group] ?? {}, name);
  });
  return [...new Set(missing.map(([area, group, name]) => `${area}:${group}.${name}`))];
}

/** What the entries made by `fillAuditLog` are about, for searching them. */
export const FILLED = {
  days: { first: '2019-01-01', last: '2026-12-20' },
  userId: (number: number) => numbered('a0', number),
  personId: (number: number) => numbered('b0', number),
};
const numbered = (prefix: string, number: number) =>
  `${prefix}000000-0000-4000-8000-${String(number).padStart(12, '0')}`;

/**
 * Adds entries like those of several busy years, directly in the database because making them
 * through the API would take hours. One of 20 users makes 40% of them, and some make very few.
 * There are 5,000 people, and three kinds of action that come from importing, editing and scanning.
 */
export async function fillAuditLog(system: TestSystem, count: number): Promise<void> {
  const id = (prefix: string, number: string) =>
    `('${prefix}000000-0000-4000-8000-' || lpad((${number})::text, 12, '0'))::uuid`;
  await queryAsOwner(
    system.database,
    `
    INSERT INTO audit.entry
      (id, recorded_at, actor_id, actor_username, action, record_type, record_id, person_id, changes, details)
    SELECT
      gen_random_uuid(),
      timestamptz '2019-01-01 00:00+03' + n * (interval '2910 days' / ${count}),
      ${id('a0', 'actor')}, 'user-' || actor,
      kind.action, kind.record_type,
      CASE WHEN kind.about_person THEN ${id('b0', 'person')} ELSE ${id('a0', 'actor')} END,
      CASE WHEN kind.about_person THEN ${id('b0', 'person')} END,
      kind.changes, '{}'
    FROM generate_series(1, ${count}) n
    CROSS JOIN LATERAL (
      SELECT
        -- Spread evenly but without a pattern, and the same in every run.
        1 + floor(19.99 * power((hashint8(n) & 65535) / 65536.0, 4))::int AS actor,
        1 + (hashint8(n + 7) & 1048575) % 5000 AS person,
        (hashint8(n + 13) & 65535) % 100 AS chance
    ) random
    JOIN LATERAL (
      VALUES
        (0, 49, 'example.checked_in', 'example.attendance', true, '{"status": {"old": null, "new": "present"}}'::jsonb),
        (50, 74, 'example.details_changed', 'example.person', true, '{"phone": {"sensitive": true}, "city": {"old": "Adama", "new": "Hawassa"}}'),
        (75, 94, 'identity.signed_in', 'identity.account', false, '{}'),
        (95, 99, 'example.spiritual_details_viewed', 'example.person', true, '{}')
    ) kind (least_chance, most_chance, action, record_type, about_person, changes)
      ON random.chance BETWEEN kind.least_chance AND kind.most_chance`,
  );
  const [filled] = (await queryAsOwner(
    system.database,
    `SELECT count(*)::int AS entries FROM audit.entry WHERE action LIKE 'example.%' OR actor_username LIKE 'user-%'`,
  )) as { entries: number }[];
  if (filled?.entries !== count) throw new Error(`The log has ${filled?.entries} entries`);
  // PostgreSQL does this by itself some time after so many entries have been added.
  await queryAsOwner(system.database, 'ANALYZE audit.entry');
}
