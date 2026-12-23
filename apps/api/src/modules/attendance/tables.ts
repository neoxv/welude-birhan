import type { AttendanceStatus, CheckInMethod, CheckInReason } from '@wbssms/shared/attendance';
import { pgSchema, text, timestamp, uuid } from 'drizzle-orm/pg-core';

const attendance = pgSchema('attendance');

export const program = attendance.table('program', {
  id: uuid('id').primaryKey(),
  name: text('name').notNull(),
  /** Null for an open Program. */
  sectionIds: uuid('section_ids').array(),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull(),
});

export const session = attendance.table('session', {
  id: uuid('id').primaryKey(),
  programId: uuid('program_id').notNull(),
  startsAt: timestamp('starts_at', { withTimezone: true }).notNull(),
  location: text('location').notNull(),
  openedAt: timestamp('opened_at', { withTimezone: true }),
  closedAt: timestamp('closed_at', { withTimezone: true }),
});

export const record = attendance.table('record', {
  id: uuid('id').primaryKey(),
  sessionId: uuid('session_id').notNull(),
  personId: uuid('person_id').notNull(),
  status: text('status').$type<AttendanceStatus>().notNull(),
  recordedAt: timestamp('recorded_at', { withTimezone: true }).notNull(),
  recordedBy: uuid('recorded_by').notNull(),
  recordedByUsername: text('recorded_by_username').notNull(),
  method: text('method').$type<CheckInMethod>(),
  reason: text('reason').$type<CheckInReason>(),
});
