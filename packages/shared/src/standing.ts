import { z } from 'zod';

/** What kind of Member someone is. */
export const Category = z.enum(['child', 'candidate', 'regular', 'special_regular', 'honorary']);
export type Category = z.infer<typeof Category>;
/** Whether someone is a Regular Member, with special standing or without. */
export const isRegular = (category: Category): boolean =>
  category === 'regular' || category === 'special_regular';

/** What state a Membership is in. */
export const Status = z.enum(['probation', 'active', 'on_leave', 'suspended', 'terminated']);
export type Status = z.infer<typeof Status>;

/** What a Membership says about a person on one day. All three are null for whoever has none. */
export const Standing = z.object({
  memberNumber: z.string().nullable(),
  category: Category.nullable(),
  status: Status.nullable(),
});
export type Standing = z.infer<typeof Standing>;
