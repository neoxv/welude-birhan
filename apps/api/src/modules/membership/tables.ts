import type { FormType } from '@wbssms/shared/membership';
import type { Category, Status } from '@wbssms/shared/standing';
import { and, eq, isNull } from 'drizzle-orm';
import { boolean, date, integer, pgSchema, text, timestamp, uuid } from 'drizzle-orm/pg-core';

const schema = pgSchema('membership');

export const membership = schema.table('membership', {
  id: uuid('id').primaryKey(),
  personId: uuid('person_id').notNull(),
  joinedOn: date('joined_on').notNull(),
  memberNumber: text('member_number').notNull(),
  oldPaperId: text('old_paper_id'),
  /**
   * The one that goes on, if the person had two before their records were joined. This one then has no
   * periods and says nothing but its number and paper ID, which still find the person.
   */
  mergedInto: uuid('merged_into'),
});

/** The one Membership of a person that goes on. */
export const isOf = (personId: string) =>
  and(eq(membership.personId, personId), isNull(membership.mergedInto));

/** What an HR Head said about two Memberships of one person that did not agree. */
export const standingChoice = schema.table('standing_choice', {
  id: uuid('id').primaryKey(),
  rightId: uuid('right_id').notNull(),
  otherId: uuid('other_id').notNull(),
  /** Stands for all that both said at that time. */
  state: text('state').notNull(),
  reason: text('reason').notNull(),
  decisionReference: text('decision_reference'),
  recordedAt: timestamp('recorded_at', { withTimezone: true }).notNull(),
});

export const numberSequence = schema.table('number_sequence', {
  letter: text('letter').notNull(),
  /** The last two digits of the Ethiopian year. */
  year: integer('year').notNull(),
  lastIssued: integer('last_issued').notNull(),
});

export const form = schema.table('form', {
  id: uuid('id').primaryKey(),
  membershipId: uuid('membership_id').notNull(),
  type: text('type').$type<FormType>().notNull(),
  filedOn: date('filed_on').notNull(),
  recordedAt: timestamp('recorded_at', { withTimezone: true }).notNull(),
  completionVerified: boolean('completion_verified'),
  formerSchool: text('former_school'),
  letterReference: text('letter_reference'),
  believerDeclared: boolean('believer_declared'),
  bylawsAccepted: boolean('bylaws_accepted'),
  churchEducation: text('church_education'),
  decisionReference: text('decision_reference'),
});

export const categoryPeriod = schema.table('category_period', {
  id: uuid('id').primaryKey(),
  membershipId: uuid('membership_id').notNull(),
  category: text('category').$type<Category>().notNull(),
  startsOn: date('starts_on').notNull(),
  /** The last day. The day before `startsOn` if it was replaced before it began. */
  endsOn: date('ends_on'),
  formId: uuid('form_id'),
  decisionId: uuid('decision_id'),
  /** See `Period` in `platform/database/periods.ts`. */
  replacedBy: uuid('replaced_by'),
});

export const statusPeriod = schema.table('status_period', {
  id: uuid('id').primaryKey(),
  membershipId: uuid('membership_id').notNull(),
  status: text('status').$type<Status>().notNull(),
  startsOn: date('starts_on').notNull(),
  /** The last day, as above. Whoever stores one also stores the period that follows. */
  endsOn: date('ends_on'),
  /** The last day of a Probation of fixed length, which itself lasts until a Permanent Form. */
  probationEndsOn: date('probation_ends_on'),
  formId: uuid('form_id'),
  decisionId: uuid('decision_id'),
  replacedBy: uuid('replaced_by'),
});

export const decision = schema.table('decision', {
  id: uuid('id').primaryKey(),
  membershipId: uuid('membership_id').notNull(),
  /** Either this or the next. */
  status: text('status').$type<Status>(),
  category: text('category').$type<Category>(),
  startsOn: date('starts_on').notNull(),
  /** The last day that was decided. The period tells when the Status ended. */
  endsOn: date('ends_on'),
  terminationReasonId: uuid('termination_reason_id'),
  reason: text('reason'),
  decisionReference: text('decision_reference'),
  letterReference: text('letter_reference'),
  recordedAt: timestamp('recorded_at', { withTimezone: true }).notNull(),
});

/** A decision that was called off before it began: for a reason, or because of another decision. */
export const calledOff = schema.table('called_off', {
  id: uuid('id').primaryKey(),
  decisionId: uuid('decision_id').notNull(),
  reason: text('reason'),
  decisionReference: text('decision_reference'),
  becauseOf: uuid('because_of'),
  recordedAt: timestamp('recorded_at', { withTimezone: true }).notNull(),
});
