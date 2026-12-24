import { z, type ZodType } from 'zod';
import { inFieldGroup } from './access.ts';
import { IsoDate, RecordedDate } from './calendar.ts';
import { Standing } from './standing.ts';
import { EnglishText } from './text.ts';

/** A detail that may be missing. Leaving it out of a request is the same as sending null. */
const optional = <T extends ZodType>(schema: T) => schema.nullable().default(null);

/** One of a person's names in English spelling, such as `Haile`, `Gebre'el` or `G/Mariam`. */
export const PersonName = z
  .string()
  .overwrite((name) =>
    name
      .replace(/[\u2018\u2019]/g, "'")
      .replace(/\s+/g, ' ')
      .trim(),
  )
  .max(60)
  .regex(/^[A-Za-z]+(?:[ '/.-]+[A-Za-z]+)*\.?$/, 'must be in English letters');

/**
 * A phone number. It may be typed as people write it, such as `0911 23 45 67`, and is always stored
 * and sent in the international format, `+251911234567`. A number from abroad begins with + or 00.
 */
export const PhoneNumber = z
  .string()
  .max(40)
  .overwrite(internationalNumber)
  .regex(/^\+(251[1-9]\d{8}|(?!251)[1-9]\d{7,14})$/, 'must be a phone number');

function internationalNumber(typed: string): string {
  const number = typed.replace(/[\s().-]/g, '').replace(/^00/, '+');
  const national = /^(?:\+?251)?0?([1-9]\d{8})$/.exec(number)?.[1];
  return national ? `+251${national}` : number;
}

export const Gender = z.enum(['female', 'male']);
export type Gender = z.infer<typeof Gender>;

export const Names = z.object({
  givenName: PersonName,
  fatherName: PersonName,
  grandfatherName: PersonName,
});
export type Names = z.infer<typeof Names>;

export const fullName = ({ givenName, fatherName, grandfatherName }: Names): string =>
  `${givenName} ${fatherName} ${grandfatherName}`;

/*
 * The details of a person come in parts. Each has its own fields on the form and its own place in
 * the profile, so a part can grow, and another can be added, without touching the rest.
 */

export const PersonalDetails = z.object({
  gender: Gender,
  birthDate: RecordedDate,
  baptismalName: optional(PersonName),
  placeOfBirth: optional(EnglishText),
});
export type PersonalDetails = z.infer<typeof PersonalDetails>;

export const Address = z.object({
  subCity: optional(EnglishText),
  woreda: optional(EnglishText),
  kebele: optional(EnglishText),
  houseNumber: optional(EnglishText),
  landmark: optional(EnglishText),
});
export type Address = z.infer<typeof Address>;

export const MAX_PHONES = 5;

export const ContactDetails = z.object({
  /** The first is the one to call. */
  phones: z.array(PhoneNumber).max(MAX_PHONES),
  address: Address.prefault({}),
  /** Whom to call if something happens. */
  emergencyContact: optional(z.object({ name: PersonName, phone: PhoneNumber })),
});
export type ContactDetails = z.infer<typeof ContactDetails>;

/** Education and work. The ids are of items in the lists of the settings. */
export const WorkDetails = z.object({
  educationLevelId: optional(z.uuid()),
  fieldOfStudy: optional(EnglishText),
  occupationId: optional(z.uuid()),
  employmentId: optional(z.uuid()),
  skillIds: z.array(z.uuid()).max(50).default([]),
});
export type WorkDetails = z.infer<typeof WorkDetails>;

/**
 * People on record whom someone new resembles, and who are somebody else: the officer saw them and
 * decided so. While one is missing here, saving is refused with 409 `duplicates.undecided`, and
 * `POST /duplicates/search` shows who it is.
 */
const NotDuplicateOf = z.array(z.uuid()).max(100).default([]);

/** Someone to record as family: a person on record already, or a new one who need not be a Learner. */
export const Relative = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('existing'), id: z.uuid() }),
  Names.extend({
    kind: z.literal('new'),
    phones: z.array(PhoneNumber).max(5).default([]),
    notDuplicateOf: NotDuplicateOf,
  }),
]);
export type Relative = z.infer<typeof Relative>;

/** How a guardian gave consent: on paper, in person, or by phone. */
export const ConsentMethod = z.enum(['written', 'spoken', 'phone']);
export type ConsentMethod = z.infer<typeof ConsentMethod>;

/** That a guardian agreed to the school keeping a child's details. */
export const NewConsent = z.object({ method: ConsentMethod, givenOn: IsoDate });
export type NewConsent = z.infer<typeof NewConsent>;

export const NewFamily = z.object({
  /** The adult who is responsible for the person. Required under 18. */
  guardian: optional(
    z.object({
      /** An item in the list of relationships: what they are to the person. If left out, Guardian. */
      relationshipId: optional(z.uuid()),
      relative: Relative,
      /** The officer decided that this new guardian is not the newcomer, whom they resemble. */
      isSomeoneElse: z.boolean().default(false),
    }),
  ),
  /** Given by that guardian. It can be recorded later as well. */
  consent: optional(NewConsent),
});
export type NewFamily = z.infer<typeof NewFamily>;

/** A newcomer to register as a Learner. */
export const NewPerson = Names.extend({
  /** The Section that fits their age, if left out. Someone too young for any has none. */
  sectionId: z.uuid().optional(),
  personal: PersonalDetails,
  /** One phone is required, of their own or of the guardian. */
  contact: ContactDetails,
  work: WorkDetails.prefault({}),
  family: NewFamily.prefault({}),
  notDuplicateOf: NotDuplicateOf,
  /**
   * Someone on record only for another person, such as a guardian, who is registered now and stays
   * the same person. Names and details on record already stay as they are, whatever is sent; only
   * what is missing is added, and further phones.
   */
  onRecordAs: z.uuid().optional(),
});
export type NewPerson = z.infer<typeof NewPerson>;

export const RegisteredPerson = z.object({ id: z.uuid() });
export type RegisteredPerson = z.infer<typeof RegisteredPerson>;

/** The basic details: what everyone who may see the person sees. */
export const PersonSummary = Names.extend({
  id: z.uuid(),
  /** Their Section today, or null for someone too young for any. */
  sectionId: z.uuid().nullable(),
  /** Registered to study or attend, without a Membership and so without a Member Number. */
  isLearner: z.boolean(),
  /** A Learner who has left the school or died. A Member who has is Terminated. */
  isFormerLearner: z.boolean(),
  /** The Member Number, Category and Status. */
  ...Standing.shape,
});
export type PersonSummary = z.infer<typeof PersonSummary>;

/** What a profile is incomplete without, as long as it applies to the person. */
export const MissingDetail = z.enum([
  'primaryGuardian',
  'guardianPhone',
  'consent',
  'baptismalName',
  'placeOfBirth',
  'address',
  'emergencyContact',
  'educationLevel',
  'occupation',
  'employment',
]);
export type MissingDetail = z.infer<typeof MissingDetail>;

export const PersonProfile = PersonSummary.extend({
  personal: inFieldGroup(
    'personal_details',
    // Someone who is on record only for another person, such as a guardian, may lack these two.
    PersonalDetails.extend({ gender: Gender.nullable(), birthDate: RecordedDate.nullable() }),
  ),
  contact: inFieldGroup('personal_details', ContactDetails),
  work: inFieldGroup('personal_details', WorkDetails),
  /** The profile is complete once nothing is missing. */
  missing: inFieldGroup('personal_details', z.array(MissingDetail)),
});
export type PersonProfile = z.infer<typeof PersonProfile>;

export const PeopleQuery = z.object({ page: z.coerce.number().int().min(1).default(1) });
export type PeopleQuery = z.infer<typeof PeopleQuery>;

export const People = z.object({
  /** One page, ordered by name. */
  items: z.array(
    PersonSummary.extend({ isIncomplete: inFieldGroup('personal_details', z.boolean()) }),
  ),
  /** How many there are on all pages. */
  total: z.int(),
  pageSize: z.int(),
});
export type People = z.infer<typeof People>;
