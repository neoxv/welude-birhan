import { z, type ZodType } from 'zod';
import { inFieldGroup } from './access.ts';
import { IsoDate } from './calendar.ts';
import { Departure } from './departures.ts';
import { FormType, Reference } from './membership.ts';
import { Category, Status } from './standing.ts';
import { RecordedCorrection } from './membership-corrections.ts';
import { Explanation } from './text.ts';

/** What the school decided on paper about a Member or Learner: a Recorded Decision. */

/** Special Regular needs more than this many years as a Regular Member. */
export const SPECIAL_REGULAR_YEARS = 20;

/** A decision can be recorded at most this many months before it takes effect. */
export const MONTHS_AHEAD = 12;

/** What is decided can end at most this many years after the day on which it is recorded. */
export const YEARS_UNTIL_END = 5;

const optional = <T extends ZodType>(schema: T) => schema.nullable().default(null);

const base = {
  /** The first day on which it holds. It may lie in the past, because decisions are made on paper. */
  startsOn: IsoDate,
  reason: optional(Explanation),
  /** Such as the number of the minutes. */
  decisionReference: optional(Reference),
};
const status = <S extends Status>(value: S) => ({
  kind: z.literal('status'),
  status: z.literal(value),
  ...base,
});

/** A new Status. On the day after an end that is known, the Member is Active again by itself. */
export const StatusDecision = z.discriminatedUnion('status', [
  z.object(status('active')),
  z.object({
    ...status('on_leave'),
    /** The last day. */
    endsOn: optional(IsoDate),
  }),
  z.object({
    ...status('suspended'),
    endsOn: IsoDate,
    reason: Explanation,
    decisionReference: Reference,
  }),
  z.object({
    ...status('terminated'),
    /** An item in the list of termination reasons. It decides which references are needed. */
    terminationReasonId: z.uuid(),
    letterReference: optional(Reference),
  }),
  /** A readmission. */
  z.object({
    ...status('probation'),
    endsOn: optional(IsoDate),
    decisionReference: Reference,
  }),
]);
export type StatusDecision = z.infer<typeof StatusDecision>;

/** Which references a termination needs, by the code of its reason. */
export function referencesFor(
  code: string | null | undefined,
): readonly ('decisionReference' | 'letterReference')[] {
  if (code === 'death' || code === 'withdrawal') return [];
  return code === 'transfer_out' ? ['decisionReference', 'letterReference'] : ['decisionReference'];
}

export const CategoryDecision = z.object({
  kind: z.literal('category'),
  category: z.literal('special_regular'),
  ...base,
});
export type CategoryDecision = z.infer<typeof CategoryDecision>;

/** A move to another Section. */
export const SectionDecision = z.object({
  kind: z.literal('section'),
  sectionId: z.uuid(),
  ...base,
});
export type SectionDecision = z.infer<typeof SectionDecision>;

/** That a change which was recorded will not come after all. Only before it has begun. */
export const CallingOff = z.object({
  kind: z.literal('calling_off'),
  /** The `id` of the planned change. */
  plannedId: z.uuid(),
  reason: Explanation,
  decisionReference: base.decisionReference,
});
export type CallingOff = z.infer<typeof CallingOff>;

export const NewDecision = z.discriminatedUnion('kind', [
  StatusDecision,
  CategoryDecision,
  SectionDecision,
  CallingOff,
]);
export type NewDecision = z.infer<typeof NewDecision>;

export const DecisionKind = z.enum(['status', 'category', 'section']);
export type DecisionKind = z.infer<typeof DecisionKind>;

export const DecisionsQuery = z.object({
  /** The day on which the decision would take effect. */
  on: IsoDate,
});
export type DecisionsQuery = z.infer<typeof DecisionsQuery>;

const dayOfEach = z.object({
  status: IsoDate.nullable(),
  category: IsoDate.nullable(),
  section: IsoDate.nullable(),
});

/** A change that is still to come and can be called off: the last one of its kind. */
export const PlannedChange = z.object({
  id: z.uuid(),
  kind: DecisionKind,
  /** A Status, a Category, or the id of a Section. */
  value: z.string(),
  startsOn: IsoDate,
  /** Whether Special Regular, also still to come, rests on it and would be called off with it. */
  endsSpecialRegular: z.boolean(),
});
export type PlannedChange = z.infer<typeof PlannedChange>;

/** What can be decided about a person with effect from one day. Everything else is refused. */
export const PossibleDecisions = z.object({
  /** Why this user can decide nothing about this person, or null. */
  blockedBy: z.enum(['own_record', 'user_unknown']).nullable(),
  statuses: z.array(Status),
  categories: z.array(Category),
  /** The ids of the Sections. */
  sections: z.array(z.uuid()),
  /** The first day that a decision of each kind can have. Null if there can be none. */
  earliest: dayOfEach,
  /** The first day of a Termination: not before a Form or a decision that changed the Category. */
  earliestTermination: IsoDate.nullable(),
  /** The first day of a change that is still to come and would be replaced. Null if there is none. */
  replaces: dayOfEach,
  /** Those of `statuses` that would call off Special Regular which is still to come. */
  endsSpecialRegular: z.array(Status),
  /** Since when they are a Candidate by age, which a Termination on that day would take back. */
  takesBackTurning18: IsoDate.nullable(),
  /** What can be called off, whatever day was asked about. */
  planned: z.array(PlannedChange),
  /** The Category on that day. */
  category: Category.nullable(),
  /** Completed years as a Regular Member before that day, for whoever is one. */
  regularYears: z.int().nullable(),
});
export type PossibleDecisions = z.infer<typeof PossibleDecisions>;

export const DecisionDetails = z.object({
  terminationReasonId: z.uuid().nullable(),
  reason: z.string().nullable(),
  decisionReference: z.string().nullable(),
  letterReference: z.string().nullable(),
});
export type DecisionDetails = z.infer<typeof DecisionDetails>;

/** Why a change was called off. Without a reason, another decision left nothing for it to rest on. */
export const CalledOff = z.object({
  reason: z.string().nullable(),
  decisionReference: z.string().nullable(),
});
export type CalledOff = z.infer<typeof CalledOff>;

/** A time in which a person had one Status, one Category or one Section. */
export const TimelineItem = z.object({
  id: z.uuid(),
  kind: DecisionKind,
  /** A Status, a Category, or the id of a Section. */
  value: z.string(),
  startsOn: IsoDate,
  /** The last day. Null while no end is known. */
  endsOn: IsoDate.nullable(),
  /** Another change took its place before it began, so it never applied. */
  isReplaced: z.boolean(),
  /** It began by itself: a Status after one whose end was known, or a Category by turning 18. */
  isAutomatic: z.boolean(),
  /** The Form that led to it, if one did. */
  form: FormType.nullable(),
  /** Null if no decision led to it. */
  decision: inFieldGroup('decision_details', DecisionDetails.nullable()),
  /** Null unless it was called off before it began. */
  calledOff: inFieldGroup('decision_details', CalledOff.nullable()),
});
export type TimelineItem = z.infer<typeof TimelineItem>;

export const Timeline = z.object({
  /** The latest first. */
  items: z.array(TimelineItem),
  /** What was put right about the Membership, the latest first. */
  corrections: inFieldGroup('decision_details', z.array(RecordedCorrection)),
  /** When they left as a Learner, died or came back, the latest first. */
  departures: inFieldGroup('decision_details', z.array(Departure)),
});
export type Timeline = z.infer<typeof Timeline>;
