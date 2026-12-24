import { z } from 'zod';
import { IsoDate } from './calendar.ts';
import { Explanation } from './text.ts';

/*
 * A Learner has no Status, so a departure says that they have left the school or died. From its day on
 * they are a former Learner.
 */

export const DepartureKind = z.enum(['left', 'died']);
export type DepartureKind = z.infer<typeof DepartureKind>;

export const NewDeparture = z.object({
  kind: DepartureKind,
  /** The first day on which they are no Learner any more, or the day of the death. Not after today. */
  startsOn: IsoDate,
  reason: Explanation,
});
export type NewDeparture = z.infer<typeof NewDeparture>;

/** That someone who had left is a Learner again. */
export const Return = z.object({
  /** The first day on which they are here again. */
  startsOn: IsoDate,
  reason: Explanation,
});
export type Return = z.infer<typeof Return>;

/** That the last departure was recorded by mistake, and why. */
export const DepartureMistake = z.object({ reason: Explanation });
export type DepartureMistake = z.infer<typeof DepartureMistake>;

export const Departure = NewDeparture.extend({
  id: z.uuid(),
  reason: z.string(),
  /** Null as long as they have not come back. */
  return: z.object({ startsOn: IsoDate, reason: z.string() }).nullable(),
  /** Not null if it never happened. */
  mistake: z.object({ reason: z.string() }).nullable(),
});
export type Departure = z.infer<typeof Departure>;
