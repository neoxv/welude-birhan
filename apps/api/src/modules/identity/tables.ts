import type { Calendar } from '@wbssms/shared/calendar';
import type { Role } from '@wbssms/shared/identity';
import type { Language } from '@wbssms/shared/preferences';
import {
  boolean,
  customType,
  date,
  integer,
  pgSchema,
  text,
  timestamp,
  uuid,
} from 'drizzle-orm/pg-core';

const identity = pgSchema('identity');
const bytea = customType<{ data: Buffer }>({ dataType: () => 'bytea' });
const instant = (name: string) => timestamp(name, { withTimezone: true });

export const account = identity.table('account', {
  id: uuid('id').primaryKey(),
  username: text('username').notNull(),
  passwordHash: text('password_hash').notNull(),
  createdAt: instant('created_at').notNull(),
  language: text('language').$type<Language>().notNull().default('en'),
  calendar: text('calendar').$type<Calendar>().notNull().default('ethiopian'),
  deactivatedAt: instant('deactivated_at'),
  failedAttempts: integer('failed_attempts').notNull().default(0),
  lockedAt: instant('locked_at'),
  /** Encrypted, like the next. Two-step sign-in is on while there is one. */
  twoStepSecret: text('two_step_secret'),
  twoStepNewSecret: text('two_step_new_secret'),
  twoStepLastCounter: integer('two_step_last_counter'),
});

export const recoveryCode = identity.table('recovery_code', {
  id: uuid('id').primaryKey(),
  accountId: uuid('account_id').notNull(),
  codeHash: bytea('code_hash').notNull(),
  createdAt: instant('created_at').notNull(),
  spentAt: instant('spent_at'),
});

export const roleGrant = identity.table('role_grant', {
  id: uuid('id').primaryKey(),
  accountId: uuid('account_id').notNull(),
  role: text('role').$type<Role>().notNull(),
  grantedAt: instant('granted_at').notNull(),
  sectionId: uuid('section_id'),
  startsOn: date('starts_on').notNull(),
  endsOn: date('ends_on'),
  withdrawnAt: instant('withdrawn_at'),
});

export const linkedPerson = identity.table('linked_person', {
  id: uuid('id').primaryKey(),
  accountId: uuid('account_id').notNull(),
  personId: uuid('person_id').notNull(),
  linkedAt: instant('linked_at').notNull(),
  /** Null while the link holds. */
  endedAt: instant('ended_at'),
});

export const session = identity.table('session', {
  id: uuid('id').primaryKey(),
  accountId: uuid('account_id').notNull(),
  tokenHash: bytea('token_hash').notNull(),
  signedInAt: instant('signed_in_at').notNull(),
  lastActiveAt: instant('last_active_at').notNull(),
  endedAt: instant('ended_at'),
  endedIdle: boolean('ended_idle').notNull().default(false),
});
