import { z } from 'zod';
import { Gender } from './people.ts';
import { Category, Status } from './standing.ts';
import { TypedText } from './text.ts';

const Age = z.coerce.number().int().min(0).max(120);

/**
 * What people can be filtered by. All that is given must hold of a person, on the day asked about.
 * The values are texts or numbers, so the address of a page can hold them.
 */
export const PeopleFilters = z
  .object({
    sectionId: z.uuid(),
    /** What they are on that day. Whoever is on record only for another person is none of these. */
    kind: z.enum(['learner', 'member', 'former_learner']),
    category: Category,
    status: Status,
    /** In completed years, both included. An approximate birth date counts as its estimate. */
    minAge: Age,
    maxAge: Age,
    gender: Gender,
    /** Items in the lists of the settings, also retired ones. */
    educationLevelId: z.uuid(),
    occupationId: z.uuid(),
    employmentId: z.uuid(),
    profile: z.literal('incomplete'),
  })
  .partial();
export type PeopleFilters = z.infer<typeof PeopleFilters>;

/**
 * The filters by personal details. They find only people whose personal details the user may see, and
 * are refused to anyone who may see nobody's.
 */
export const personalFilters = [
  'minAge',
  'maxAge',
  'gender',
  'educationLevelId',
  'occupationId',
  'employmentId',
  'profile',
] as const satisfies (keyof PeopleFilters)[];

export const PeopleSearch = PeopleFilters.extend({
  /**
   * Names, or parts of them, in any order and spelling; or a Member Number, an old paper ID or a
   * phone. A phone finds only people whose personal details the user may see.
   */
  text: TypedText.min(2).max(100).optional(),
});
export type PeopleSearch = z.infer<typeof PeopleSearch>;

export const PeopleSearchPage = PeopleSearch.extend({
  page: z.coerce.number().int().min(1).default(1),
});
export type PeopleSearchPage = z.infer<typeof PeopleSearchPage>;
