import { z, type ZodType } from 'zod';
import { inFieldGroup } from './access.ts';
import { RecordedDate } from './calendar.ts';
import {
  Address,
  ContactDetails,
  Gender,
  Names,
  PersonalDetails,
  PersonName,
  WorkDetails,
} from './people.ts';
import { TypedText } from './text.ts';

/*
 * To change a person, a form reads the details, and sends back only those that the user changed. So
 * what someone else changed meanwhile is never sent back as it was. Null clears a detail.
 */

/** The details that can be corrected, side by side. Sections and Memberships change by decision. */
export const EditableDetails = Names.extend({
  // Someone who is on record only for another person, such as a guardian, may lack these two.
  gender: Gender.nullable(),
  birthDate: RecordedDate.nullable(),
  baptismalName: PersonalDetails.shape.baptismalName.unwrap(),
  placeOfBirth: PersonalDetails.shape.placeOfBirth.unwrap(),
  phones: ContactDetails.shape.phones,
  subCity: Address.shape.subCity.unwrap(),
  woreda: Address.shape.woreda.unwrap(),
  kebele: Address.shape.kebele.unwrap(),
  houseNumber: Address.shape.houseNumber.unwrap(),
  landmark: Address.shape.landmark.unwrap(),
  emergencyContact: ContactDetails.shape.emergencyContact.unwrap(),
  educationLevelId: WorkDetails.shape.educationLevelId.unwrap(),
  fieldOfStudy: WorkDetails.shape.fieldOfStudy.unwrap(),
  occupationId: WorkDetails.shape.occupationId.unwrap(),
  employmentId: WorkDetails.shape.employmentId.unwrap(),
  skillIds: WorkDetails.shape.skillIds.unwrap(),
});
export type EditableDetails = z.infer<typeof EditableDetails>;
export type DetailField = keyof EditableDetails;

/** What HR alone knows about a person. */
export const SpiritualDetails = z.object({
  /** The name of the priest to whom they confess. */
  confessorFather: PersonName.nullable(),
  /** An item in the list of repentance statuses. */
  repentanceStatusId: z.uuid().nullable(),
});
export type SpiritualDetails = z.infer<typeof SpiritualDetails>;

/** Which state of the record a form started from. A save from an older one is refused. */
const version = z.int().min(0);

/** Why something was changed. In English, as is everything outside the translation files. */
export const Reason = TypedText.min(1)
  .max(300)
  .refine((text) => !/\p{Script=Ethiopic}/u.test(text), 'must be in English');

/** The reason is needed if something that was recorded is changed or cleared. */
const change = { version, reason: Reason.nullable().default(null) };

export const DetailsToEdit = z.object({ version, details: EditableDetails });
export type DetailsToEdit = z.infer<typeof DetailsToEdit>;
export const DetailsChange = z.object({
  ...change,
  changes: EditableDetails.partial(),
  /** That the officer knows that the new birth date does not fit the Category, and means it. */
  ageConfirmed: z.boolean().default(false),
});
export type DetailsChange = z.infer<typeof DetailsChange>;

/** The version is 0 while nothing has been recorded. */
export const RecordedSpiritualDetails = z.object({ version, details: SpiritualDetails });
export type RecordedSpiritualDetails = z.infer<typeof RecordedSpiritualDetails>;
export const SpiritualDetailsChange = z.object({ ...change, changes: SpiritualDetails.partial() });
export type SpiritualDetailsChange = z.infer<typeof SpiritualDetailsChange>;

/** Whether recording `after` loses something of `before`. Filling in what was missing does not. */
export function needsReason(field: string, before: unknown, after: unknown): boolean {
  if (before === null) return false;
  if (!Array.isArray(before) || !Array.isArray(after)) return true;
  // The first phone is the one to call, so their order matters. That of skills does not.
  return field === 'phones'
    ? before.some((phone, index) => after[index] !== phone)
    : before.some((item) => !after.includes(item));
}

/** As it was recorded then, whatever is asked of a new value today. */
const PastValue = z.union([
  z.string(),
  z.array(z.string()),
  RecordedDate,
  z.object({ name: z.string(), phone: z.string() }),
  z.null(),
]);
export type PastValue = z.infer<typeof PastValue>;

const fieldChange = <T extends ZodType>(field: T) =>
  z.object({ field, old: PastValue, new: PastValue });

/** One save. */
const entry = {
  id: z.uuid(),
  changedAt: z.iso.datetime(),
  username: z.string(),
  /** It was made to another record of the person, which was joined with this one. */
  isOfOther: z.boolean(),
};

/** What was changed about a person, the latest first. */
export const DetailsHistory = z.object({
  items: z.array(
    z.object({
      ...entry,
      names: z.array(fieldChange(Names.keyof())),
      personal: inFieldGroup('personal_details', z.array(fieldChange(EditableDetails.keyof()))),
      /** Can itself tell something personal, also about a change of the name. */
      reason: inFieldGroup('personal_details', z.string().nullable()),
    }),
  ),
});
export type DetailsHistory = z.infer<typeof DetailsHistory>;

/** The same for the spiritual details, apart from it so that the other does not hint at this. */
export const SpiritualHistory = z.object({
  items: z.array(
    z.object({
      ...entry,
      changes: z.array(fieldChange(SpiritualDetails.keyof())),
      reason: z.string().nullable(),
    }),
  ),
});
export type SpiritualHistory = z.infer<typeof SpiritualHistory>;
