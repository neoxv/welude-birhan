import type { ListName, MemberNumberFormat, UnitType } from '@wbssms/shared/settings';
import { boolean, date, integer, pgSchema, text, uuid } from 'drizzle-orm/pg-core';

const settings = pgSchema('settings');

export const section = settings.table('section', {
  id: uuid('id').primaryKey(),
  code: text('code').notNull(),
  name: text('name').notNull(),
  letter: text('letter').notNull(),
});

export const ageBand = settings.table('age_band', {
  /** `-infinity` for the set that the school began with. */
  startsOn: date('starts_on').notNull(),
  sectionId: uuid('section_id').notNull(),
  minAge: integer('min_age').notNull(),
  maxAge: integer('max_age'),
});

export const listItem = settings.table('list_item', {
  id: uuid('id').primaryKey(),
  list: text('list').$type<ListName>().notNull(),
  code: text('code'),
  name: text('name').notNull(),
  position: integer('position').notNull(),
  fixed: boolean('fixed').notNull().default(false),
  retired: boolean('retired').notNull().default(false),
});

export const unit = settings.table('unit', {
  id: uuid('id').primaryKey(),
  code: text('code'),
  type: text('type').$type<UnitType>().notNull(),
  name: text('name').notNull(),
  parentId: uuid('parent_id'),
  startsOn: date('starts_on'),
  endsOn: date('ends_on'),
});

export const thresholds = settings.table('thresholds', {
  failedAttempts: integer('failed_attempts').notNull(),
  idleMinutes: integer('idle_minutes').notNull(),
  lateGraceMinutes: integer('late_grace_minutes').notNull(),
  lockingDays: integer('locking_days').notNull(),
});

export const memberNumberFormat = settings.table('member_number_format', {
  separator: text('separator').$type<MemberNumberFormat['separator']>().notNull(),
  sequenceDigits: integer('sequence_digits').notNull(),
});
