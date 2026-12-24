import { boolean, customType, pgSchema, text, timestamp, uuid } from 'drizzle-orm/pg-core';

const cards = pgSchema('cards');

const bytea = customType<{ data: Buffer }>({ dataType: () => 'bytea' });

export const code = cards.table('code', {
  id: uuid('id').primaryKey(),
  personId: uuid('person_id').notNull(),
  tokenHash: bytea('token_hash').notNull(),
  /** Null once the code is cancelled. */
  encryptedToken: text('encrypted_token'),
  /** It works beside the one that is printed, since two records of the person were joined. */
  isExtra: boolean('is_extra').notNull().default(false),
  issuedAt: timestamp('issued_at', { withTimezone: true }).notNull(),
  cancelledAt: timestamp('cancelled_at', { withTimezone: true }),
});
