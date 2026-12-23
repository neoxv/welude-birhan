import type { Precision } from '@wbssms/shared/calendar';
import type { Gender } from '@wbssms/shared/people';
import { date, pgSchema, text, timestamp, uuid } from 'drizzle-orm/pg-core';

const people = pgSchema('people');

export const person = people.table('person', {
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
});

export const sectionPeriod = people.table('section_period', {
  id: uuid('id').primaryKey(),
  personId: uuid('person_id').notNull(),
  sectionId: uuid('section_id').notNull(),
  startsOn: date('starts_on').notNull(),
  /** The last day. The day before `startsOn` if it was replaced at once and covers no day. */
  endsOn: date('ends_on'),
});
