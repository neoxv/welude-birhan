import { customType, pgSchema, text, timestamp, uuid } from 'drizzle-orm/pg-core';

const cards = pgSchema('cards');

const bytea = customType<{ data: Buffer }>({ dataType: () => 'bytea' });

export const code = cards.table('code', {
  id: uuid('id').primaryKey(),
  personId: uuid('person_id').notNull(),
  tokenHash: bytea('token_hash').notNull(),
  /** Null once the code is cancelled. */
  encryptedToken: text('encrypted_token'),
  issuedAt: timestamp('issued_at', { withTimezone: true }).notNull(),
  cancelledAt: timestamp('cancelled_at', { withTimezone: true }),
});
