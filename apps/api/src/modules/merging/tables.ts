import { bigint, pgSchema, text, timestamp, uuid } from 'drizzle-orm/pg-core';

const merging = pgSchema('merging');

/** What an HR Head who is neither of two people says before their records are joined. */
export const hrHeadAnswer = merging.table('hr_head_answer', {
  id: uuid('id').primaryKey(),
  /** The lesser of the two ids. */
  oneId: uuid('one_id').notNull(),
  otherId: uuid('other_id').notNull(),
  /** Whose Category and Status are right. Null if the two agreed. */
  rightId: uuid('right_id'),
  /** The ids of all changes that were on record then, planned ones too. */
  seen: uuid('seen').array().notNull(),
  /** Those among them that were still to come and would have taken effect. */
  planned: uuid('planned').array().notNull(),
  /** Those among them of which it was known that an account of the other person had recorded them. */
  byTheOther: uuid('by_the_other').array().notNull(),
  reason: text('reason').notNull(),
  decisionReference: text('decision_reference'),
  sequence: bigint('sequence', { mode: 'number' }).generatedAlwaysAsIdentity(),
  recordedAt: timestamp('recorded_at', { withTimezone: true }).notNull(),
  /** The account. */
  recordedBy: uuid('recorded_by').notNull(),
});

/** A pair that a Records Officer has sent to the HR Heads. */
export const hrHeadRequest = merging.table('hr_head_request', {
  id: uuid('id').primaryKey(),
  /** The lesser of the two ids. */
  oneId: uuid('one_id').notNull(),
  otherId: uuid('other_id').notNull(),
  recordedAt: timestamp('recorded_at', { withTimezone: true }).notNull(),
  /** The account. */
  recordedBy: uuid('recorded_by').notNull(),
  /** When an officer said after it that they are two people. */
  withdrawnAt: timestamp('withdrawn_at', { withTimezone: true }),
});
