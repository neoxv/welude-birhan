import type { AttendanceStatus, CheckInMethod, CheckInReason } from '@wbssms/shared/attendance';
import {
  bigint,
  boolean,
  date,
  integer,
  pgSchema,
  text,
  timestamp,
  uuid,
} from 'drizzle-orm/pg-core';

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
  /** Fixed at the closing. Null until then, and for a Session closed before this was stored. */
  lastDayToCorrect: date('last_day_to_correct'),
  /** Since when, by whom and why the attendance is entered from a paper list. Null if it is not. */
  enteredLaterAt: timestamp('entered_later_at', { withTimezone: true }),
  enteredLaterBy: uuid('entered_later_by'),
  enteredLaterByUsername: text('entered_later_by_username'),
  enteredLaterReason: text('entered_later_reason'),
});

export const record = attendance.table('record', {
  id: uuid('id').primaryKey(),
  sessionId: uuid('session_id').notNull(),
  personId: uuid('person_id').notNull(),
  /** Null once a correction says that someone did not come who was not expected either. */
  status: text('status').$type<AttendanceStatus>(),
  /** What it said before a merge kept the other record of the person. Nothing reads it. */
  statusBeforeMerge: text('status_before_merge').$type<AttendanceStatus>(),
  recordedAt: timestamp('recorded_at', { withTimezone: true }).notNull(),
  recordedBy: uuid('recorded_by').notNull(),
  recordedByUsername: text('recorded_by_username').notNull(),
  method: text('method').$type<CheckInMethod>(),
  reason: text('reason').$type<CheckInReason>(),
  /** Whether they were on the Roster, and in what Section, when the Session closed. */
  isExpected: boolean('is_expected'),
  sectionId: uuid('section_id'),
  correctedAt: timestamp('corrected_at', { withTimezone: true }),
});

export const correction = attendance.table('correction', {
  id: uuid('id').primaryKey(),
  /** The order in which they were made. */
  sequence: bigint('sequence', { mode: 'number' }).generatedAlwaysAsIdentity(),
  recordId: uuid('record_id').notNull(),
  oldStatus: text('old_status').$type<AttendanceStatus>(),
  newStatus: text('new_status').$type<AttendanceStatus>(),
  reason: text('reason').notNull(),
  correctedAt: timestamp('corrected_at', { withTimezone: true }).notNull(),
  correctedBy: uuid('corrected_by').notNull(),
  correctedByUsername: text('corrected_by_username').notNull(),
});

/** The attendance of the whole school in an Ethiopian month. Written once and never changed. */
export const schoolMonth = attendance.table('school_month', {
  firstDay: date('first_day').primaryKey(),
  sessions: integer('sessions').notNull(),
  came: integer('came').notNull(),
  didNotCome: integer('did_not_come').notNull(),
  visits: integer('visits').notNull(),
  peopleExpected: integer('people_expected').notNull(),
  storedAt: timestamp('stored_at', { withTimezone: true }).notNull(),
});
