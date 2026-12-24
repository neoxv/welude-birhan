import { z } from 'zod';
import { inFieldGroup } from './access.ts';
import { IsoDate } from './calendar.ts';
import { DecisionKind } from './decisions.ts';
import { DuplicateReason } from './duplicates.ts';
import { EditableDetails, Reason } from './editing.ts';
import { Family } from './family.ts';
import { Reference } from './membership.ts';
import { PersonSummary } from './people.ts';

/*
 * Two records of the same person are joined into one. One record is kept. The other stays on record
 * as it was and leads to the one that was kept.
 */

/** What an officer decides about. The parts of an address make sense only together. */
export const MergeField = z.enum([
  'givenName',
  'fatherName',
  'grandfatherName',
  'gender',
  'birthDate',
  'baptismalName',
  'placeOfBirth',
  'phones',
  'address',
  'emergencyContact',
  'educationLevelId',
  'fieldOfStudy',
  'occupationId',
  'employmentId',
  'skillIds',
]);
export type MergeField = z.infer<typeof MergeField>;

/** The details in a field. */
export function detailsIn(field: MergeField): readonly (keyof EditableDetails)[] {
  return field === 'address' ? ['subCity', 'woreda', 'kebele', 'houseNumber', 'landmark'] : [field];
}

/** Of these, everything in both records can be kept. */
export const canKeepBoth = (field: MergeField): field is 'phones' | 'skillIds' =>
  field === 'phones' || field === 'skillIds';

export const isRecorded = (details: EditableDetails, field: MergeField): boolean =>
  detailsIn(field).some((detail) => {
    const value = details[detail];
    return Array.isArray(value) ? value.length > 0 : value !== null;
  });

/** Whether both records say something, and not the same. Then an officer has to choose. */
export const isContested = (
  one: EditableDetails,
  other: EditableDetails,
  field: MergeField,
): boolean =>
  isRecorded(one, field) &&
  isRecorded(other, field) &&
  detailsIn(field).some((detail) => comparable(one[detail]) !== comparable(other[detail]));

/** The order of phones or skills is no difference between two records. */
const comparable = (value: EditableDetails[keyof EditableDetails]): string =>
  JSON.stringify(Array.isArray(value) ? [...value].sort() : value);

/** The id of the record whose value is kept, or both for what is a list. */
const Choice = z.union([z.uuid(), z.literal('both')]);
export type Choice = z.infer<typeof Choice>;

const areTwo = (one: string, other: string) => one !== other;

export const Merge = z
  .object({
    /** The record that goes on. */
    keptId: z.uuid(),
    /** The record that is joined with it. */
    mergedId: z.uuid(),
    /** As the comparison gave it. If anything it showed has changed since, the merge is refused. */
    state: z.string().max(100),
    /** One for each field on which the two records differ. What only one of them has is kept anyway. */
    choices: z.partialRecord(MergeField, Choice).default({}),
    /** The record whose Section is right, if the comparison leaves that open. */
    sectionOf: z.uuid().nullable().default(null),
    /** The record whose primary guardian is responsible, if both have another one. */
    primaryGuardianOf: z.uuid().nullable().default(null),
    /** How the officer knows that they are one person. */
    reason: Reason,
    /** That the birth date is right although it does not fit the Category, as in `DetailsChange`. */
    ageConfirmed: z.boolean().default(false),
  })
  .refine(({ keptId, mergedId }) => areTwo(keptId, mergedId), 'must be two people');
export type Merge = z.infer<typeof Merge>;

/** Two people on record, whichever way round. */
export const Pair = z
  .object({ one: z.uuid(), other: z.uuid() })
  .refine(({ one, other }) => areTwo(one, other), 'must be two people');
export type Pair = z.infer<typeof Pair>;

/** What an HR Head who is neither of the two says: that their records can be joined. */
export const HrHeadAnswer = z
  .object({
    one: z.uuid(),
    other: z.uuid(),
    /**
     * The Person whose Category and Status are right on every day on which both had one. Needed if
     * the two do not agree.
     */
    rightId: z.uuid().nullable().default(null),
    state: z.string().max(100),
    reason: Reason,
    decisionReference: Reference.nullable().default(null),
  })
  .refine(({ one, other }) => areTwo(one, other), 'must be two people');
export type HrHeadAnswer = z.infer<typeof HrHeadAnswer>;

/** What an HR Head has to decide before two records can be joined. */
export const HrHeadQuestion = z.object({
  /** The two Memberships do not agree, so one of them has to be the right one. */
  isContested: z.boolean(),
  /**
   * What else follows from joining them. `own_decision`: an account of the one, or nobody knows
   * which, recorded a decision about the other. `regular_since`: they would have been a Regular
   * Member on other days than one record says.
   */
  because: z.array(z.enum(['own_decision', 'regular_since'])),
});
export type HrHeadQuestion = z.infer<typeof HrHeadQuestion>;

/** Two people on record who may be the same. */
export const DuplicatePair = z.object({
  people: z.tuple([PersonSummary, PersonSummary]),
  reasons: z.array(DuplicateReason),
  /** An HR Head has to decide before they can be joined. */
  needsHrHead: z.boolean(),
});
export type DuplicatePair = z.infer<typeof DuplicatePair>;
export const DuplicatePairs = z.object({ items: z.array(DuplicatePair) });
export type DuplicatePairs = z.infer<typeof DuplicatePairs>;

/** A time in which someone had one Status, Category or Section. */
export const MergePeriod = z.object({
  kind: DecisionKind,
  /** A Status, a Category, or the id of a Section. */
  value: z.string(),
  startsOn: IsoDate,
  endsOn: IsoDate.nullable(),
});
export type MergePeriod = z.infer<typeof MergePeriod>;

/** One of the two records. */
export const MergeSide = PersonSummary.extend({
  /** Since when they are a Learner or Member. Null for someone on record only for another person. */
  learnerFrom: IsoDate.nullable(),
  /** The first day of the Membership. */
  joinedOn: IsoDate.nullable(),
  oldPaperId: z.string().nullable(),
  /** The latest first. */
  periods: z.array(MergePeriod),
  hasCard: z.boolean(),
  /** At how many Sessions something is recorded. */
  sessions: z.int(),
  details: inFieldGroup('personal_details', EditableDetails),
  family: inFieldGroup('personal_details', Family),
});
export type MergeSide = z.infer<typeof MergeSide>;

export const MergeComparison = z.object({
  sides: z.tuple([MergeSide, MergeSide]),
  /** Stands for everything that this says. */
  state: z.string(),
  /** Why they may be the same. Empty if their names are not alike. */
  reasons: z.array(DuplicateReason),
  /** An officer decided earlier that they are two people. */
  isDecidedNotDuplicate: z.boolean(),
  /** Whether the pair is in the list of those who may be the same, where HR Heads find it. */
  isListed: z.boolean(),
  /**
   * Why this user cannot join them: one of them is the user, or they are each other's family, or one
   * is a former Learner and the other still belongs to the school.
   */
  blockedBy: z.enum(['own_record', 'related', 'one_has_left']).nullable(),
  /** Whether this user may join them, as long as nothing else is in the way. */
  mayJoin: z.boolean(),
  /** What this user has to decide as an HR Head. Null for everyone else, who only get `needsHrHead`. */
  question: HrHeadQuestion.nullable(),
  /** What follows by itself, whichever record is kept. */
  outcome: z.object({
    /** That of the Membership which began first. */
    memberNumber: z.string().nullable(),
    /** The Status and Category from the beginning. Empty while an HR Head has to decide. */
    standing: z.array(MergePeriod),
    needsHrHead: z.boolean(),
    /** The Person whose Category and Status an HR Head has found right. */
    standingOf: z.uuid().nullable(),
    /** The Sections, if they follow by themselves. Otherwise an officer says whose are right. */
    sections: z.array(z.object({ of: z.uuid(), periods: z.array(MergePeriod) })).max(2),
    /** Both have a primary guardian, and not the same one. */
    needsPrimaryGuardian: z.boolean(),
    /** Ties that end, because the same relative is tied to both records and the other tie says more. */
    endedTies: z.array(z.uuid()),
    /** At how many Sessions both are on record. */
    sharedSessions: z.int(),
  }),
});
export type MergeComparison = z.infer<typeof MergeComparison>;

export const Merged = z.object({ id: z.uuid() });
export type Merged = z.infer<typeof Merged>;

/**
 * The details of the record that is kept. What only one of them has is kept, and `choices` decides
 * where they differ. Call it only once there is a choice for every contested field.
 */
export function joinedDetails(
  kept: { id: string; details: EditableDetails },
  merged: { id: string; details: EditableDetails },
  choices: Merge['choices'],
): EditableDetails {
  const result: EditableDetails = { ...kept.details };
  for (const field of MergeField.options) {
    const isOpen = isContested(kept.details, merged.details, field);
    if (isOpen && choices[field] === 'both' && canKeepBoth(field)) {
      result[field] = [...new Set([...kept.details[field], ...merged.details[field]])];
      continue;
    }
    const takesMerged = isOpen
      ? choices[field] === merged.id
      : !isRecorded(kept.details, field) && isRecorded(merged.details, field);
    if (!takesMerged) continue;
    for (const detail of detailsIn(field)) {
      Object.assign(result, { [detail]: merged.details[detail] });
    }
  }
  return result;
}
