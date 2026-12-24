import { z, type ZodType } from 'zod';
import { inFieldGroup } from './access.ts';
import { IsoDate } from './calendar.ts';
import { NewPerson } from './people.ts';
import { Category, Status } from './standing.ts';
import { EnglishText, TypedText } from './text.ts';

/** The youngest at which someone can become a Member. */
export const MEMBERSHIP_AGE = 4;

const optional = <T extends ZodType>(schema: T) => schema.nullable().default(null);

/** What a paper is known by, such as a minute number. Copied as it is, so in any script. */
export const Reference = TypedText.min(1).max(100);

/** An old paper ID as it is compared: everyone writes the strokes and spaces in one in another way. */
export const paperIdKey = (typed: string): string => typed.replace(/[\s./_-]/g, '').toLowerCase();

/** That the officer has seen proof, or that the person has declared something. Only yes will do. */
const Confirmed = z.literal(true);

export const FormType = z.enum(['child', 'temporary', 'permanent', 'honorary']);
export type FormType = z.infer<typeof FormType>;

const base = {
  /** The number on an old paper, by which the person can still be found. */
  oldPaperId: optional(Reference),
  /** The date on the paper, from which it counts. Null for today. */
  filedOn: optional(IsoDate),
};

export const ChildForm = z.object({ type: z.literal('child'), ...base });

/** For someone who finished the first semester of Year 1, or who comes from another Sunday school. */
export const TemporaryForm = z.discriminatedUnion('basis', [
  z.object({
    type: z.literal('temporary'),
    basis: z.literal('first_semester'),
    completionVerified: Confirmed,
    ...base,
  }),
  z.object({
    type: z.literal('temporary'),
    basis: z.literal('transfer'),
    formerSchool: EnglishText,
    letterReference: Reference,
    ...base,
  }),
]);

export const PermanentForm = z.object({
  type: z.literal('permanent'),
  /** Of Year 2. */
  completionVerified: Confirmed,
  believerDeclared: Confirmed,
  bylawsAccepted: Confirmed,
  /** Only for clergy and deacons: what proves their church education. */
  clergy: optional(z.object({ churchEducation: Reference })),
  ...base,
});

export const HonoraryForm = z.object({
  type: z.literal('honorary'),
  decisionReference: Reference,
  ...base,
});

/** What starts a Membership, or makes a Child or Candidate a Regular Member. */
export const Form = z.discriminatedUnion('type', [
  ChildForm,
  TemporaryForm,
  PermanentForm,
  HonoraryForm,
]);
export type Form = z.infer<typeof Form>;

/** A newcomer who files a Form at once. */
export const NewMember = NewPerson.extend({ form: Form });
export type NewMember = z.infer<typeof NewMember>;

export const RegisteredMember = z.object({ id: z.uuid(), memberNumber: z.string() });
export type RegisteredMember = z.infer<typeof RegisteredMember>;

/** The Member Number, which is new only for someone who was not a Member before. */
export const FormAccepted = z.object({ memberNumber: z.string() });
export type FormAccepted = z.infer<typeof FormAccepted>;

/** A Form on record. What it did not ask for is null. */
export const FiledForm = z.object({
  id: z.uuid(),
  type: FormType,
  filedOn: IsoDate,
  /** Of the first semester of Year 1 or of Year 2. False for an import without proof. */
  completionVerified: z.boolean().nullable(),
  formerSchool: z.string().nullable(),
  letterReference: z.string().nullable(),
  churchEducation: z.string().nullable(),
  decisionReference: z.string().nullable(),
});
export type FiledForm = z.infer<typeof FiledForm>;

export const Membership = z.object({
  memberNumber: z.string(),
  joinedOn: IsoDate,
  oldPaperId: z.string().nullable(),
  category: Category,
  categorySince: IsoDate,
  status: Status,
  statusSince: IsoDate,
  /** The last day of the Status, if it is known. Another one is on record from the next day. */
  statusUntil: IsoDate.nullable(),
  /** The last day of a Probation of fixed length. It lasts on until a Permanent Form is filed. */
  probationEndsOn: IsoDate.nullable(),
  /** The latest first. */
  forms: inFieldGroup('personal_details', z.array(FiledForm)),
});
export type Membership = z.infer<typeof Membership>;

export const MembershipOfPerson = z.object({
  /** Null for a Learner. */
  membership: Membership.nullable(),
  /** The Forms that the user may file for this person today. */
  canFile: z.array(FormType),
  /** Whether the user is or was linked to this person. Then another officer files their Forms. */
  isOwn: z.boolean(),
});
export type MembershipOfPerson = z.infer<typeof MembershipOfPerson>;
