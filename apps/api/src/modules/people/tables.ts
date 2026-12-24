import type { Precision } from '@wbssms/shared/calendar';
import type { DepartureKind } from '@wbssms/shared/departures';
import type { DetailField } from '@wbssms/shared/editing';
import type { ConsentMethod, Gender } from '@wbssms/shared/people';
import {
  bigint,
  boolean,
  date,
  integer,
  jsonb,
  pgSchema,
  text,
  timestamp,
  uuid,
} from 'drizzle-orm/pg-core';
import type { FieldChange } from './record-change.ts';

const people = pgSchema('people');

const personColumns = {
  id: uuid('id').primaryKey(),
  givenName: text('given_name').notNull(),
  fatherName: text('father_name').notNull(),
  grandfatherName: text('grandfather_name').notNull(),
  /** Null for someone who is on record only for another person, such as a guardian. */
  learnerFrom: date('learner_from'),

  gender: text('gender').$type<Gender>(),
  birthDate: date('birth_date'),
  birthDatePrecision: text('birth_date_precision').$type<Precision>(),
  baptismalName: text('baptismal_name'),
  placeOfBirth: text('place_of_birth'),

  phones: text('phones').array().notNull(),
  subCity: text('sub_city'),
  woreda: text('woreda'),
  kebele: text('kebele'),
  houseNumber: text('house_number'),
  landmark: text('landmark'),
  emergencyName: text('emergency_name'),
  emergencyPhone: text('emergency_phone'),

  educationLevelId: uuid('education_level_id'),
  fieldOfStudy: text('field_of_study'),
  occupationId: uuid('occupation_id'),
  employmentId: uuid('employment_id'),
  skillIds: uuid('skill_ids').array().notNull(),

  registeredAt: timestamp('registered_at', { withTimezone: true }).notNull(),
  /** Goes up with every change to the details, so that a save from an older state is noticed. */
  version: integer('version').notNull().default(1),
};

/**
 * Everyone on record. It is a view, which leaves out records that were joined with another one. So a
 * query cannot find someone twice.
 */
export const person = people.table('person', personColumns);

/** The table behind it, also with the records that were joined with another one. */
export const personRecord = people.table('person_record', {
  ...personColumns,
  /** The record that everything is in now. This one stays as it was at the merge. */
  mergedInto: uuid('merged_into'),
});

/** Two records of one person that were joined. `keptId` is the one that was kept at that time. */
export const merge = people.table('merge', {
  id: uuid('id').primaryKey(),
  keptId: uuid('kept_id').notNull(),
  mergedId: uuid('merged_id').notNull(),
  reason: text('reason').notNull(),
  mergedAt: timestamp('merged_at', { withTimezone: true }).notNull(),
  mergedBy: uuid('merged_by').notNull(),
  username: text('username').notNull(),
});

export const sectionPeriod = people.table('section_period', {
  id: uuid('id').primaryKey(),
  personId: uuid('person_id').notNull(),
  sectionId: uuid('section_id').notNull(),
  startsOn: date('starts_on').notNull(),
  /** The last day. The day before `startsOn` if it was replaced at once and covers no day. */
  endsOn: date('ends_on'),
  /** What a decision said that led to it. */
  reason: text('reason'),
  decisionReference: text('decision_reference'),
  decidedAt: timestamp('decided_at', { withTimezone: true }),
  /** The account. Null for a move that was recorded before this was stored. */
  decidedBy: uuid('decided_by'),
  /** See `Period` in `platform/database/periods.ts`. */
  replacedBy: uuid('replaced_by'),
});

/** A move that was called off before it began. */
export const calledOffMove = people.table('called_off_move', {
  id: uuid('id').primaryKey(),
  sectionPeriodId: uuid('section_period_id').notNull(),
  reason: text('reason').notNull(),
  decisionReference: text('decision_reference'),
  recordedAt: timestamp('recorded_at', { withTimezone: true }).notNull(),
  /** The account, as above. */
  recordedBy: uuid('recorded_by'),
});

/** That a Learner has left the school or died. For a Member, a Status says so. */
export const departure = people.table('departure', {
  id: uuid('id').primaryKey(),
  personId: uuid('person_id').notNull(),
  kind: text('kind').$type<DepartureKind>().notNull(),
  startsOn: date('starts_on').notNull(),
  reason: text('reason').notNull(),
  recordedAt: timestamp('recorded_at', { withTimezone: true }).notNull(),
  /** The account, as are the other two. */
  recordedBy: uuid('recorded_by').notNull(),
  /** The last day before they came back. */
  endsOn: date('ends_on'),
  returnReason: text('return_reason'),
  returnedBy: uuid('returned_by'),
  /** It was recorded by mistake, and counts on no day. */
  mistakeReason: text('mistake_reason'),
  mistakenBy: uuid('mistaken_by'),
});

export const familyTie = people.table('family_tie', {
  id: uuid('id').primaryKey(),
  personId: uuid('person_id').notNull(),
  /** The parent, guardian, spouse or sibling of the person. */
  relativeId: uuid('relative_id').notNull(),
  relationshipId: uuid('relationship_id').notNull(),
  isPrimaryGuardian: boolean('is_primary_guardian').notNull(),
  addedAt: timestamp('added_at', { withTimezone: true }).notNull(),
  /** Null while the tie holds. */
  endedAt: timestamp('ended_at', { withTimezone: true }),
});

export const consent = people.table('consent', {
  id: uuid('id').primaryKey(),
  personId: uuid('person_id').notNull(),
  givenBy: uuid('given_by').notNull(),
  givenOn: date('given_on').notNull(),
  method: text('method').$type<ConsentMethod>().notNull(),
  recordedAt: timestamp('recorded_at', { withTimezone: true }).notNull(),
});

/** Who changed something, whom it is about, and in which order. */
const change = {
  id: uuid('id').primaryKey(),
  sequence: bigint('sequence', { mode: 'number' }).generatedAlwaysAsIdentity(),
  personId: uuid('person_id').notNull(),
  changedAt: timestamp('changed_at', { withTimezone: true }).notNull(),
  changedBy: uuid('changed_by').notNull(),
  username: text('username').notNull(),
  /** The merge that brought it here. Then it is about the record that was joined with this one. */
  mergeId: uuid('merge_id'),
};

export const detailChange = people.table('detail_change', {
  ...change,
  reason: text('reason'),
  changes: jsonb('changes').$type<FieldChange<DetailField>[]>().notNull(),
});

/** Encrypted for the place `people.spiritual_details:<person id>`. */
export const spiritualDetails = people.table('spiritual_details', {
  personId: uuid('person_id').primaryKey(),
  version: integer('version').notNull(),
  encrypted: text('encrypted').notNull(),
});

/** The reason and the changes, encrypted for the place `people.spiritual_change:<id>`. */
export const spiritualChange = people.table('spiritual_change', {
  ...change,
  encrypted: text('encrypted').notNull(),
});

/** Pairs of people who resemble each other and are not the same. `personId` is the lesser id. */
export const notDuplicate = people.table('not_duplicate', {
  id: uuid('id').primaryKey(),
  personId: uuid('person_id').notNull(),
  otherId: uuid('other_id').notNull(),
  decidedAt: timestamp('decided_at', { withTimezone: true }).notNull(),
});
