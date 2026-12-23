import { z } from 'zod';

/**
 * The body of every refusal the API makes on purpose.
 *
 * `code` is `<area>.<reason>`. The web application shows the translation at `<area>:errors.<reason>`;
 * `message` is for developers and never reaches a user.
 */
export const ApiErrorBody = z.object({
  code: z.string(),
  message: z.string(),
  /** Which fields of the request were wrong, as dotted paths. */
  fields: z.array(z.object({ path: z.string(), message: z.string() })).optional(),
});
export type ApiErrorBody = z.infer<typeof ApiErrorBody>;
