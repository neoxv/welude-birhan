import { z } from 'zod';
import { IsoDate } from './calendar.ts';
import { Preferences } from './preferences.ts';
import { TypedText } from './text.ts';

export const Role = z.enum([
  'system_administrator',
  'records_officer',
  'hr_officer',
  'hr_head',
  'attendance_operator',
  'section_head',
  'auditor',
]);
export type Role = z.infer<typeof Role>;

/** Usernames ignore capitals: "Almaz" and "almaz" are the same account. */
export const Username = z
  .string()
  .trim()
  .toLowerCase()
  .regex(
    /^[a-z0-9][a-z0-9._-]{2,49}$/,
    'must be 3 to 50 letters, digits, dots, hyphens or underscores',
  );

export const NewPassword = z.string().min(12, 'must have at least 12 characters').max(128);

/** Deliberately loose: a badly formed username must look the same as an unknown one. */
export const SignInRequest = z.object({
  username: TypedText.toLowerCase().min(1).max(200),
  password: z.string().min(1).max(200),
});
export type SignInRequest = z.infer<typeof SignInRequest>;

/** One role held by one user. Days are in the time of Addis Ababa, and both are included. */
export const RoleGrant = z.object({
  id: z.uuid(),
  role: Role,
  /** The only Section it applies to, or null for the whole school. */
  sectionId: z.uuid().nullable(),
  startsOn: IsoDate,
  /** Null until someone withdraws the role. */
  endsOn: IsoDate.nullable(),
});
export type RoleGrant = z.infer<typeof RoleGrant>;

export const CurrentSession = z.object({
  user: z.object({
    id: z.uuid(),
    username: z.string(),
    roles: z.array(Role),
    preferences: Preferences,
    /** The grants behind `roles` that apply today. `new Access(grants)` tells what they allow. */
    grants: z.array(RoleGrant),
  }),
  signedInAt: z.iso.datetime(),
  /** The date at the school, by the server's clock. A phone's own clock may be wrong. */
  today: IsoDate,
});
export type CurrentSession = z.infer<typeof CurrentSession>;

/** An account as a System Administrator sees it. */
export const UserAccount = z.object({
  id: z.uuid(),
  username: z.string(),
  /** A deactivated account cannot sign in. */
  active: z.boolean(),
  createdAt: z.iso.datetime(),
  /** Those that apply today or will later. The audit log has the others. */
  grants: z.array(RoleGrant),
});
export type UserAccount = z.infer<typeof UserAccount>;

export const UserAccounts = z.object({ items: z.array(UserAccount) });

export const NewUser = z.object({ username: Username, password: NewPassword });
export type NewUser = z.infer<typeof NewUser>;

export const UserChange = z.object({ active: z.boolean() });
export type UserChange = z.infer<typeof UserChange>;

export const NewGrant = z.object({
  role: Role,
  /** Required for a Section Head. */
  sectionId: z.uuid().optional(),
  /** Today, if left out. */
  startsOn: IsoDate.optional(),
  endsOn: IsoDate.optional(),
});
export type NewGrant = z.infer<typeof NewGrant>;
