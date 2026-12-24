import { z } from 'zod';
import { IsoDate } from './calendar.ts';
import {
  ChildForm,
  FormType,
  HonoraryForm,
  PermanentForm,
  Reference,
  TemporaryForm,
} from './membership.ts';
import { Category } from './standing.ts';
import { Explanation } from './text.ts';

/** What an HR Head puts right about a Membership that was copied wrongly from the papers. */

const [FirstSemesterForm, TransferForm] = TemporaryForm.options;

const notHere = { oldPaperId: true, filedOn: true } as const;

/** What a Form really says. Its day and the old paper ID are corrected by themselves. */
export const CorrectedForm = z.discriminatedUnion('type', [
  ChildForm.omit(notHere),
  z.discriminatedUnion('basis', [
    // An import may have come without proof, which may turn up or prove wrong.
    FirstSemesterForm.omit(notHere).extend({ completionVerified: z.boolean() }),
    TransferForm.omit(notHere),
  ]),
  PermanentForm.omit(notHere).extend({ completionVerified: z.boolean() }),
  HonoraryForm.omit(notHere),
]);
export type CorrectedForm = z.infer<typeof CorrectedForm>;

const base = { reason: Explanation };

export const MembershipCorrection = z.discriminatedUnion('kind', [
  z.object({
    kind: z.literal('paper_id'),
    /** Null if there is none. */
    oldPaperId: Reference.nullable(),
    /** That the officer has looked again, and the school did give this ID to someone else as well. */
    isShared: z.boolean().default(false),
    ...base,
  }),
  z.object({
    kind: z.literal('dates'),
    joinedOn: IsoDate,
    /** For whoever is or was Regular: the day of joining if they never were anything else. */
    regularSince: IsoDate.nullable().default(null),
    ...base,
  }),
  z.object({
    kind: z.literal('form'),
    formId: z.uuid(),
    /** Another type makes it another Category. */
    form: CorrectedForm,
    ...base,
  }),
  /** The last change of the Category never happened, so the one before it goes on. */
  z.object({ kind: z.literal('taking_back'), ...base }),
]);
export type MembershipCorrection = z.infer<typeof MembershipCorrection>;
export const CorrectionKind = z.enum(['paper_id', 'dates', 'form', 'taking_back']);
export type CorrectionKind = z.infer<typeof CorrectionKind>;

/** What the user can correct about a person. */
export const PossibleCorrections = z.object({
  /** Why this user can correct nothing about this person, or null. */
  blockedBy: z.enum(['own_record', 'user_unknown']).nullable(),
  /** Empty for a Learner. */
  kinds: z.array(CorrectionKind),
  /** Null for whoever never was Regular. */
  regularSince: IsoDate.nullable(),
  /**
   * If two Memberships were joined and the later one is right: the first day on which it counts. That
   * day stays, and "Regular since" is a day after it, unless it began with a Permanent Form.
   */
  laterMembershipFrom: IsoDate.nullable(),
  /** The Forms that count, with the types that each can have been instead of its own. */
  forms: z.array(z.object({ id: z.uuid(), types: z.array(FormType) })),
  /** The last change of the Category, if it can be taken back. */
  takesBack: z.object({ category: Category, becomes: Category }).nullable(),
});
export type PossibleCorrections = z.infer<typeof PossibleCorrections>;

/** What would follow from a correction, to look at before it is recorded. */
export const PreviewOfCorrection = z.object({
  /** Completed years as a Regular Member until today, as they are and as they would be. */
  regularYears: z.object({ old: z.int(), new: z.int() }),
});
export type PreviewOfCorrection = z.infer<typeof PreviewOfCorrection>;

/** Each fact that a correction can change, by the name that it has in the texts. */
export const CorrectedField = z.enum([
  'oldPaperId',
  'joinedOn',
  'regularSince',
  'category',
  'status',
  'probationEndsOn',
  'type',
  'completionVerified',
  'formerSchool',
  'letterReference',
  'churchEducation',
  'decisionReference',
]);
export type CorrectedField = z.infer<typeof CorrectedField>;

const Fact = z.union([z.string(), z.boolean()]).nullable();
export const CorrectedFact = z.object({ field: CorrectedField, old: Fact, new: Fact });
export type CorrectedFact = z.infer<typeof CorrectedFact>;

export const RecordedCorrection = z.object({
  id: z.uuid(),
  kind: CorrectionKind,
  recordedAt: z.iso.datetime(),
  reason: z.string(),
  changes: z.array(CorrectedFact),
});
export type RecordedCorrection = z.infer<typeof RecordedCorrection>;
