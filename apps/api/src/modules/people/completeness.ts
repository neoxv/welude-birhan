import { type IsoDate, isMinor, minorsBornFrom } from '@wbssms/shared/calendar';
import type { MissingDetail } from '@wbssms/shared/people';
import { getTableColumns, is, type SQL, sql } from 'drizzle-orm';
import { PgColumn } from 'drizzle-orm/pg-core';
import { birthDateOf } from './person-details.ts';
import { consent, familyTie, person } from './tables.ts';

/** Whether the primary guardian of the person in the query is on record, and `also` holds of them. */
const hasGuardian = (also: SQL) => sql<boolean>`EXISTS (
  SELECT 1 FROM ${familyTie} tie JOIN ${person} guardian ON guardian.id = tie.relative_id
  WHERE tie.person_id = ${person}.id AND tie.is_primary_guardian AND tie.ended_at IS NULL AND ${also})`;

/** What completeness is judged by, to select from `person`: the row itself and facts about family. */
export const knownColumns = {
  ...getTableColumns(person),
  primaryGuardian: hasGuardian(sql`true`),
  guardianPhone: hasGuardian(sql`cardinality(guardian.phones) > 0`),
  consent: sql<boolean>`EXISTS (SELECT 1 FROM ${consent} given WHERE given.person_id = ${person}.id)`,
};
export type Known = Omit<typeof person.$inferSelect, 'version'> &
  Record<'primaryGuardian' | 'guardianPhone' | 'consent', boolean>;

/**
 * What makes a profile incomplete, and the only place that says so. A detail is missing if none of
 * `anyOf` is known. Skills and the field of study are not here, because having none is an answer.
 */
const wanted: Record<MissingDetail, { anyOf: (keyof Known)[]; onlyOfMinors?: true }> = {
  primaryGuardian: { anyOf: ['primaryGuardian'], onlyOfMinors: true },
  guardianPhone: { anyOf: ['guardianPhone'], onlyOfMinors: true },
  consent: { anyOf: ['consent'], onlyOfMinors: true },
  baptismalName: { anyOf: ['baptismalName'] },
  placeOfBirth: { anyOf: ['placeOfBirth'] },
  address: { anyOf: ['subCity', 'woreda', 'kebele', 'houseNumber', 'landmark'] },
  emergencyContact: { anyOf: ['emergencyPhone'] },
  educationLevel: { anyOf: ['educationLevelId'] },
  occupation: { anyOf: ['occupationId'] },
  employment: { anyOf: ['employmentId'] },
};
const rules = Object.entries(wanted) as [MissingDetail, (typeof wanted)[MissingDetail]][];

/** What the profile lacks on this day. Nothing is asked of someone on record only for another. */
export function missingDetails(known: Known, day: IsoDate): MissingDetail[] {
  if (!known.learnerFrom) return [];
  const minor = isMinor(birthDateOf(known), day);
  return rules
    .filter(([, { onlyOfMinors }]) => minor || !onlyOfMinors)
    .filter(([, { anyOf }]) => anyOf.every((field) => !known[field]))
    .map(([detail]) => detail);
}

/** `isMinor` as a condition on `person`, for someone with a birth date. */
function isMinorOn(day: IsoDate): SQL {
  const cases = minorsBornFrom(day).map(
    ({ precision, ending, from }) =>
      sql`WHEN ${person}.birth_date_precision = ${precision}
        AND to_char(${person}.birth_date, 'YYYY-MM-DD') LIKE ${`%${ending}`} THEN ${from}::date`,
  );
  return sql`${person}.birth_date >= CASE ${sql.join(cases, sql` `)} END`;
}

/** `missingDetails` as a condition on `person`, to select or to filter by: whether there are any. */
export function isIncomplete(day: IsoDate): SQL<boolean> {
  const minor = isMinorOn(day);
  const missing = rules.map(([, { anyOf, onlyOfMinors }]) => {
    const known = anyOf.map((field) => {
      const column = knownColumns[field];
      return is(column, PgColumn)
        ? sql`${person}.${sql.identifier(column.name)} IS NOT NULL`
        : column;
    });
    const unknown = sql`NOT (${sql.join(known, sql` OR `)})`;
    return onlyOfMinors ? sql`(${minor} AND ${unknown})` : unknown;
  });
  return sql<boolean>`(${person}.learner_from IS NOT NULL AND (${sql.join(missing, sql` OR `)}))`;
}
