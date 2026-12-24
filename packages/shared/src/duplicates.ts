import { z } from 'zod';
import { inFieldGroup } from './access.ts';
import { RecordedDate } from './calendar.ts';
import { Gender, Names, PersonSummary, PhoneNumber } from './people.ts';

/** Who the new person is to be: a Learner, or someone on record for another person. */
export const NewAs = z.enum(['learner', 'relative']);
export type NewAs = z.infer<typeof NewAs>;

/** Someone new, by all that duplicates are found by. */
export const DuplicateSearch = Names.extend({
  as: NewAs,
  birthDate: RecordedDate.nullable().default(null),
  phones: z.array(PhoneNumber).max(5).default([]),
  /** A guardian who is new as well. They may be the same person too. */
  guardian: Names.nullable().default(null),
  guardianPhones: z.array(PhoneNumber).max(5).default([]),
  /** A guardian who is on record. */
  guardianId: z.uuid().nullable().default(null),
  /** Someone on record for another person who is to be registered: see `NewPerson`. */
  onRecordAs: z.uuid().optional(),
});
export type DuplicateSearch = z.infer<typeof DuplicateSearch>;

/** Why two people may be the same. */
export const DuplicateReason = z.enum([
  /** All three names sound alike, though they may be divided differently. */
  'same_names',
  /** The three names are the same, in another order. */
  'reordered_names',
  /** The given name and the father's name, but not the grandfather's. */
  'given_and_father_names',
  'birth_date',
  'birth_year',
  /** Of their own or of the primary guardian. */
  'phone',
]);
export type DuplicateReason = z.infer<typeof DuplicateReason>;

/**
 * Someone on record. Of a relative who does not belong to the Sections of the user, there are only
 * the names and phones, and `reasons` that rest on nothing else.
 */
export const PossibleDuplicate = PersonSummary.partial().extend({
  ...Names.shape,
  id: z.uuid(),
  phones: z.array(z.string()),
  reasons: z.array(DuplicateReason),
  gender: inFieldGroup('personal_details', Gender.nullable()),
  birthDate: inFieldGroup('personal_details', RecordedDate.nullable()),
  guardian: inFieldGroup(
    'personal_details',
    Names.extend({ phones: z.array(z.string()) }).nullable(),
  ),
});
export type PossibleDuplicate = z.infer<typeof PossibleDuplicate>;

/** The people whom someone new resembles and the user may see, the most alike first. */
export const PossibleDuplicates = z.object({
  items: z.array(PossibleDuplicate),
  /** Why the new guardian may be the new person. Empty if they are not alike. */
  guardianReasons: z.array(DuplicateReason),
});
export type PossibleDuplicates = z.infer<typeof PossibleDuplicates>;

/** The officer decided that the new person is someone on record, and so is not recorded again. */
export const SamePerson = z.object({ as: NewAs });
export type SamePerson = z.infer<typeof SamePerson>;
