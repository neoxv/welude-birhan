import { z } from 'zod';
import { IsoDate } from './calendar.ts';
import { Names, PersonSummary } from './people.ts';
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
  /** From the authenticator app, or a recovery code. Needed once the user has two-step sign-in. */
  code: z.string().trim().min(1).max(50).optional(),
});
export type SignInRequest = z.infer<typeof SignInRequest>;

/**
 * How many seconds ago the user last did something, sent by the web application with each request.
 * So a request that a page makes by itself does not keep an unattended session alive. Without it,
 * the request counts as something the user did.
 */
export const IDLE_SECONDS_HEADER = 'x-idle-seconds';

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
  /** The session ends after this many minutes in which the user did nothing. */
  idleMinutes: z.number(),
  /** True for a System Administrator without two-step sign-in, who can do nothing else before it. */
  mustSetUpTwoStep: z.boolean(),
  /** The date at the school, by the server's clock. A phone's own clock may be wrong. */
  today: IsoDate,
});
export type CurrentSession = z.infer<typeof CurrentSession>;

/** Who a user is in the register. */
export const LinkedPerson = Names.extend({
  id: z.uuid(),
  memberNumber: z.string().nullable(),
});
export type LinkedPerson = z.infer<typeof LinkedPerson>;

/** Null takes the link away. */
export const PersonLink = z.object({ personId: z.uuid().nullable() });
export type PersonLink = z.infer<typeof PersonLink>;

export const LinkablePeopleSearch = z.object({ name: TypedText.min(2).max(100) });
export type LinkablePeopleSearch = z.infer<typeof LinkablePeopleSearch>;

/** The first few people with this name, with basic details only. */
export const LinkablePeople = z.object({ items: z.array(PersonSummary) });

/** An account as a System Administrator sees it. */
export const UserAccount = z.object({
  id: z.uuid(),
  username: z.string(),
  /** A deactivated account cannot sign in. */
  active: z.boolean(),
  /** Too many failed attempts. Nobody can sign in to it until a System Administrator unlocks it. */
  locked: z.boolean(),
  /** Whether signing in takes a code as well as the password. */
  twoStep: z.boolean(),
  createdAt: z.iso.datetime(),
  /** The user's own record in the register. Null while nobody has said who they are. */
  person: LinkedPerson.nullable(),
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

export const PasswordReset = z.object({ password: NewPassword });
export type PasswordReset = z.infer<typeof PasswordReset>;

/** The user's present password, asked again because the computer may have been left unattended. */
const PresentPassword = z.string().min(1).max(200);

export const PasswordChange = z.object({
  currentPassword: PresentPassword,
  newPassword: NewPassword,
});
export type PasswordChange = z.infer<typeof PasswordChange>;

/** How the signed-in user's own two-step sign-in stands. */
export const TwoStepState = z.object({
  on: z.boolean(),
  /** Whether a role of the user demands it, so that it cannot be turned off. */
  required: z.boolean(),
  recoveryCodesLeft: z.number(),
});
export type TwoStepState = z.infer<typeof TwoStepState>;

/** What an authenticator app has to be told, by scanning `uri` as a QR code or typing `secret`. */
export const TwoStepSetup = z.object({ secret: z.string(), uri: z.string() });
export type TwoStepSetup = z.infer<typeof TwoStepSetup>;

/** Turns on what was set up. The code proves that the app shows the right ones. */
export const TwoStepConfirmation = z.object({
  password: PresentPassword,
  code: z.string().trim().min(1).max(50),
});
export type TwoStepConfirmation = z.infer<typeof TwoStepConfirmation>;

export const PasswordConfirmation = z.object({ password: PresentPassword });
export type PasswordConfirmation = z.infer<typeof PasswordConfirmation>;

/** Each signs in once without the authenticator app. They are never shown again. */
export const RecoveryCodes = z.object({ recoveryCodes: z.array(z.string()) });
export type RecoveryCodes = z.infer<typeof RecoveryCodes>;
