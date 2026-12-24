import { z } from 'zod';
import { Calendar } from './calendar.ts';

/** The folders of packages/shared/locales. */
export const Language = z.enum(['en', 'am']);
export type Language = z.infer<typeof Language>;

/** How a user wants to see the system, on every device. */
export const Preferences = z.object({ language: Language, calendar: Calendar });
export type Preferences = z.infer<typeof Preferences>;

export const ChangePreferencesRequest = Preferences.partial().refine(
  (changes) => Object.keys(changes).length > 0,
  'must have a language or a calendar',
);
export type ChangePreferencesRequest = z.infer<typeof ChangePreferencesRequest>;
