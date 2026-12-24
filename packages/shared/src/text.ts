import { z } from 'zod';

/**
 * One line that someone typed. Use it, not `z.string()`, for all text that a request brings and that
 * is stored or searched for: the database cannot take some invisible characters, such as NUL.
 */
export const TypedText = z
  .string()
  .trim()
  .refine((text) => !/[\p{Control}\p{Surrogate}]/u.test(text), 'must be one line of visible text');

/** Free text in a record. In English, as is everything outside the translation files. */
export const EnglishText = TypedText.min(1)
  .max(100)
  .refine((text) => !/\p{Script=Ethiopic}/u.test(text), 'must be in English');

/** Why, in someone's own words. In English, as is everything outside the translation files. */
export const Explanation = TypedText.min(1)
  .max(500)
  .refine((text) => !/\p{Script=Ethiopic}/u.test(text), 'must be in English');
