import { z, type ZodRawShape } from 'zod';
import { inFieldGroup } from './access.ts';
import { IsoDate } from './calendar.ts';
import { FormType } from './membership.ts';
import { PersonSummary } from './people.ts';

/**
 * The follow-up lists: people who need something from the officers who may read the list. Each says
 * who is on it today and is not stored anywhere, so someone leaves it as soon as nothing is needed.
 */

/** How many days before its last day a Probation is listed. */
export const PROBATION_NOTICE_DAYS = 14;

export const FollowUpQuery = z.object({ page: z.coerce.number().int().min(1).default(1) });
export type FollowUpQuery = z.infer<typeof FollowUpQuery>;

const listOf = <T extends ZodRawShape>(more: T) =>
  z.object({
    /** One page. */
    items: z.array(PersonSummary.extend(more)),
    /** How many there are on all pages, of those whom the user may see. */
    total: z.int(),
    pageSize: z.int(),
  });

/** Members who turned 18 and still owe a Permanent Form, whoever has waited longest first. */
export const PeopleTurned18 = listOf({
  /** With an approximate birth date, the last day that it can have been. */
  turned18On: inFieldGroup('personal_details', IsoDate),
  isApproximate: inFieldGroup('personal_details', z.boolean()),
});
export type PeopleTurned18 = z.infer<typeof PeopleTurned18>;

/**
 * Children with an approximate birth date who may be 18 by now, whoever is certainly 18 first. They
 * stay a Child until an officer corrects the birth date or makes them a Candidate.
 *
 * Most are still taken for minors, whose personal details nobody sees without a trace. So the list
 * does not show a birth date; that is in the profile, where each view is logged.
 */
export const BirthDatesToReview = listOf({
  /** Whether they are 18 whatever the exact birth date is, and so can be made a Candidate. */
  isCertainly18: z.boolean(),
});
export type BirthDatesToReview = z.infer<typeof BirthDatesToReview>;

/**
 * Members whose age does not fit their Category, ordered by name: a corrected birth date shows that
 * they are too young for it. A Child of 18 or older is on one of the lists above instead. It shows no
 * age, for the same reason as that of the birth dates.
 */
export const AgesUnlikeCategory = listOf({});
export type AgesUnlikeCategory = z.infer<typeof AgesUnlikeCategory>;

/**
 * Learners and Members under 18 without a primary guardian who can answer for them, because the one on
 * record has died, ordered by name. It does not say who died, which the family in the profile does.
 */
export const ChildrenWithoutGuardian = listOf({});
export type ChildrenWithoutGuardian = z.infer<typeof ChildrenWithoutGuardian>;

/** What ends a Probation: the day itself, a Permanent Form, or a decision that is planned already. */
export const AfterProbation = z.enum(['active', 'permanent_form', 'planned']);
export type AfterProbation = z.infer<typeof AfterProbation>;

/** Members whose Probation of fixed length ends soon or should have ended, the earliest first. */
export const ProbationsEnding = listOf({
  probationEndsOn: IsoDate,
  /** Whether that day has passed, and the Member is still on Probation. */
  isOverdue: z.boolean(),
  next: AfterProbation,
});
export type ProbationsEnding = z.infer<typeof ProbationsEnding>;

/**
 * Members with a Form of an earlier Ethiopian year that one officer put on record alone, whoever has
 * waited longest first. An HR Head compares the dates with the papers.
 */
export const OldDatesToCheck = listOf({
  forms: z.array(z.object({ id: z.uuid(), type: FormType, filedOn: IsoDate, recordedOn: IsoDate })),
  /** Why the user cannot check them: it is their own record, or nobody knows whether it is. */
  blockedBy: z.enum(['own_record', 'user_unknown']).nullable(),
});
export type OldDatesToCheck = z.infer<typeof OldDatesToCheck>;

/** Learners and Members whose age does not fit their Section today, ordered by name. */
export const PeopleOutsideSection = listOf({
  /** The Section for their age. Null if no Section has it. */
  fittingSectionId: z.uuid().nullable(),
});
export type PeopleOutsideSection = z.infer<typeof PeopleOutsideSection>;
