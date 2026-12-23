import { z } from 'zod';
import { IsoDate } from './calendar.ts';
import { Preferences } from './preferences.ts';

export const Role = z.enum(['system_administrator']);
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
  username: z.string().trim().toLowerCase().min(1).max(200),
  password: z.string().min(1).max(200),
});
export type SignInRequest = z.infer<typeof SignInRequest>;

export const CurrentSession = z.object({
  user: z.object({
    id: z.uuid(),
    username: z.string(),
    roles: z.array(Role),
    preferences: Preferences,
  }),
  signedInAt: z.iso.datetime(),
  /** The date at the school, by the server's clock. A phone's own clock may be wrong. */
  today: IsoDate,
});
export type CurrentSession = z.infer<typeof CurrentSession>;
