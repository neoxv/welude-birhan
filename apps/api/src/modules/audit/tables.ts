import { bigint, jsonb, pgSchema, text, timestamp, uuid } from 'drizzle-orm/pg-core';
import type { Changes, Json } from './changes.ts';

const audit = pgSchema('audit');

export const entry = audit.table('entry', {
  id: uuid('id').primaryKey(),
  sequence: bigint('sequence', { mode: 'number' }).generatedAlwaysAsIdentity(),
  recordedAt: timestamp('recorded_at', { withTimezone: true }).notNull(),
  actorId: uuid('actor_id'),
  actorUsername: text('actor_username'),
  action: text('action').notNull(),
  recordType: text('record_type'),
  recordId: text('record_id'),
  personId: uuid('person_id'),
  changes: jsonb('changes').$type<Changes>().notNull(),
  details: jsonb('details').$type<Record<string, Json>>().notNull(),
});
