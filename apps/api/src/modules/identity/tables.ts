import type { Calendar } from '@wbssms/shared/calendar';
import type { Role } from '@wbssms/shared/identity';
import type { Language } from '@wbssms/shared/preferences';
import { customType, pgSchema, text, timestamp, uuid } from 'drizzle-orm/pg-core';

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
});

export const roleGrant = identity.table('role_grant', {
  id: uuid('id').primaryKey(),
  accountId: uuid('account_id').notNull(),
  role: text('role').$type<Role>().notNull(),
  grantedAt: instant('granted_at').notNull(),
});

export const session = identity.table('session', {
  id: uuid('id').primaryKey(),
  accountId: uuid('account_id').notNull(),
  tokenHash: bytea('token_hash').notNull(),
  signedInAt: instant('signed_in_at').notNull(),
  endedAt: instant('ended_at'),
});
