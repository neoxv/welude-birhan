import type { IsoDate } from '@wbssms/shared/calendar';
import { and, isNull, lte, not, sql } from 'drizzle-orm';
import { standing } from './standings.ts';
import { departure, person } from './tables.ts';

/*
 * Who is a Learner on a day, as conditions on `person` that is joined with `standing`. A Membership
 * takes the place of both: whoever has one is neither a Learner nor a former one.
 */

const wasRegistered = (day: IsoDate) =>
  and(isNull(standing.memberNumber), sql`${lte(person.learnerFrom, day)} IS TRUE`);

/** Whether they had left the school or died, as far as a departure says so. */
export const hasDeparted = (day: IsoDate) => sql<boolean>`EXISTS (
  SELECT 1 FROM ${departure} gone
  WHERE gone.person_id = ${person}.id AND gone.mistake_reason IS NULL
    AND gone.starts_on <= ${day}::date AND (gone.ends_on IS NULL OR gone.ends_on >= ${day}::date))`;

export const isLearnerOn = (day: IsoDate) =>
  sql<boolean>`(${and(wasRegistered(day), not(hasDeparted(day)))})`;

export const isFormerLearnerOn = (day: IsoDate) =>
  sql<boolean>`(${and(wasRegistered(day), hasDeparted(day))})`;
