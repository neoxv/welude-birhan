import { z } from 'zod';
import { IsoDate } from './calendar.ts';
import { ConsentMethod, Names, NewConsent, Relative } from './people.ts';
import { TypedText } from './text.ts';

/** What one person is to another. */
const FamilyTie = Names.extend({
  /** Of the tie, not of the person. */
  id: z.uuid(),
  /** Leads to the other person. Null if the user may not open their profile. */
  personId: z.uuid().nullable(),
  /** An item in the list of relationships. */
  relationshipId: z.uuid(),
  /** Responsible for the other, whatever the relationship. */
  isPrimaryGuardian: z.boolean(),
});

/** A person's family: a part of their own details, for whoever may see those. */
export const Family = z.object({
  /** What others are to this person. */
  relatives: z.array(
    FamilyTie.extend({
      /** Whether they are a parent or guardian, and so may give consent. */
      isResponsible: z.boolean(),
      /** Of a parent or guardian only. Null for anyone else, whose phones are in their own profile. */
      phones: z.array(z.string()).nullable(),
      /**
       * Whether they are recorded as dead. Left out unless the user may see the reasons of decisions
       * about them, or may give a child another primary guardian than this one.
       */
      hasDied: z.boolean().optional(),
    }),
  ),
  /** Those of whom this person is the parent or guardian. */
  dependants: z.array(FamilyTie),
  /** The latest first. */
  consents: z.array(
    z.object({ id: z.uuid(), givenBy: Names, method: ConsentMethod, givenOn: IsoDate }),
  ),
});
export type Family = z.infer<typeof Family>;

export const NewFamilyTie = z.object({
  /** What the relative is to the person. */
  relationshipId: z.uuid(),
  relative: Relative,
  /** Takes the place of the present one, who stays a relative. */
  isPrimaryGuardian: z.boolean().default(false),
});
export type NewFamilyTie = z.infer<typeof NewFamilyTie>;

/** Consent of a parent or guardian, named by their tie to the person. */
export const GivenConsent = NewConsent.extend({ tieId: z.uuid() });
export type GivenConsent = z.infer<typeof GivenConsent>;

export const RelativesSearch = z.object({ name: TypedText.min(2).max(100) });
export type RelativesSearch = z.infer<typeof RelativesSearch>;

/** The first few people with this name, to choose a relative from. */
export const Relatives = z.object({
  items: z.array(
    Names.extend({
      id: z.uuid(),
      /** Null also for someone outside the Sections of the user, who learns no more than this. */
      sectionId: z.uuid().nullable(),
      /** To tell people of the same name apart. Empty for someone under 18. */
      phones: z.array(z.string()),
    }),
  ),
});
export type Relatives = z.infer<typeof Relatives>;
