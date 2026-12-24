import { HttpStatus, Inject, Injectable } from '@nestjs/common';
import type { Access, Permission } from '@wbssms/shared/access';
import { type IsoDate, yearsBefore } from '@wbssms/shared/calendar';
import type { People as PeoplePage } from '@wbssms/shared/people';
import {
  personalFilters,
  type PeopleFilters,
  type PeopleSearch,
  type PeopleSearchPage,
} from '@wbssms/shared/people-search';
import { and, eq, gt, inArray, isNotNull, isNull, lte, or, type SQL, sql } from 'drizzle-orm';
import { NoAccess } from '../../platform/access.ts';
import { ApiError } from '../../platform/api-error.ts';
import { Clock } from '../../platform/clock.ts';
import { isIncomplete } from './completeness.ts';
import { NameSearch } from './name-search.ts';
import { byName, People, type PersonOnDay } from './people.ts';
import { everyNumber, everyPaperId, standing } from './standings.ts';
import { familyTie, person, sectionPeriod } from './tables.ts';

/**
 * Finds people by a text and by filters, as far as the user may see them. The register, reports and
 * whatever else needs a list of people ask here, so that the same search always finds the same ones.
 *
 * What someone may not see must not be guessed from who is found, or from how many. So a filter by a
 * personal detail, or a phone, finds only people whose personal details the user may see, and leaves
 * out all others whether it holds of them or not.
 */
@Injectable()
export class PeopleFinder {
  constructor(
    @Inject(Clock) private readonly clock: Clock,
    @Inject(People) private readonly people: People,
    @Inject(NameSearch) private readonly names: NameSearch,
  ) {}

  /** One page of the register: today, the best matches of a text first, and then by name. */
  async page({ page, ...search }: PeopleSearchPage, access: Access): Promise<PeoplePage> {
    const day = this.clock.today();
    const { where, order } = await this.#query(search, access, 'basic_details.view', day);
    return this.people.page({ where, order, page, day });
  }

  /**
   * Everyone whom the page would find, ordered by name, as they were on a day. They are limited to
   * the Sections in which the user has the permission, such as `reports.view`, as well.
   */
  async all(
    search: PeopleSearch,
    access: Access,
    { needs, day = this.clock.today() }: { needs: Permission; day?: IsoDate },
  ): Promise<PersonOnDay[]> {
    const { where } = await this.#query(search, access, needs, day);
    return this.people.all({ where, order: byName, day });
  }

  async #query(
    { text, ...filters }: PeopleSearch,
    access: Access,
    needs: Permission,
    day: IsoDate,
  ): Promise<{ where: SQL | undefined; order: SQL[] }> {
    const { minAge, maxAge } = filters;
    if (minAge !== undefined && maxAge !== undefined && minAge > maxAge) {
      throw new ApiError(
        HttpStatus.BAD_REQUEST,
        'app.invalid_request',
        'The highest age is below the lowest',
        [{ path: 'maxAge', message: 'must not be below minAge' }],
      );
    }
    const isPersonal = personalFilters.some((filter) => filters[filter] !== undefined);
    if (isPersonal && !access.mayAnywhere('personal_details.view')) {
      throw new NoAccess(['personal_details.view']);
    }
    const mayKnow = isInOneOf(access.sections('personal_details.view'));
    const found = text === undefined ? undefined : await this.#matching(text, mayKnow);
    return {
      where: and(
        isInOneOf(access.sections('basic_details.view')),
        isInOneOf(access.sections(needs)),
        isPersonal ? mayKnow : undefined,
        ...conditionsOf(filters, day),
        found?.matches,
      ),
      order: found?.distance ? [found.distance, ...byName] : byName,
    };
  }

  /** A text is a name, a Member Number, an old paper ID or a phone. What it looks like, it may be. */
  async #matching(text: string, mayKnow: SQL | undefined) {
    const name = await this.names.find(text);
    const phone = phoneLike(text);
    const matches =
      or(
        name?.matches,
        hasMemberNumber(text),
        hasOldPaperId(text),
        phone === undefined ? undefined : and(mayKnow, hasPhone(phone)),
      ) ?? sql`false`;
    return { matches, distance: name?.distance };
  }
}

/** Whether they belong to one of these Sections on the day. True without a condition for all. */
const isInOneOf = (sections: 'all' | readonly string[]): SQL | undefined =>
  sections === 'all' ? undefined : inArray(sectionPeriod.sectionId, [...sections]);

function conditionsOf(filters: PeopleFilters, day: IsoDate): (SQL | undefined)[] {
  const { sectionId, kind, category, status, minAge, maxAge, profile } = filters;
  const { gender, educationLevelId, occupationId, employmentId } = filters;
  const isMember = isNotNull(standing.memberNumber);
  const isLearner = and(isNull(standing.memberNumber), lte(person.learnerFrom, day));
  return [
    sectionId && eq(sectionPeriod.sectionId, sectionId),
    kind && (kind === 'member' ? isMember : isLearner),
    category && eq(standing.category, category),
    status && eq(standing.status, status),
    // By the estimate, if a birth date is approximate, like the age that a profile shows.
    minAge === undefined ? undefined : lte(person.birthDate, yearsBefore(day, minAge)),
    maxAge === undefined ? undefined : gt(person.birthDate, yearsBefore(day, maxAge + 1)),
    gender && eq(person.gender, gender),
    educationLevelId && eq(person.educationLevelId, educationLevelId),
    occupationId && eq(person.occupationId, occupationId),
    employmentId && eq(person.employmentId, employmentId),
    profile && isIncomplete(day),
  ].map((condition) => condition || undefined);
}

/**
 * The whole number or its beginning, with the letter of the Section or without. Also a number that
 * they had before two records of them were joined.
 */
function hasMemberNumber(text: string): SQL | undefined {
  const typed = text.replace(/[\s-]/g, '').toUpperCase();
  if (!/^[A-Z]?\d{2,}$/.test(typed)) return undefined;
  const number = sql`replace(number, '-', '')`;
  return sql`EXISTS (SELECT 1 FROM unnest(${everyNumber}) number WHERE ${
    /^\d/.test(typed)
      ? sql`starts_with(substr(${number}, 2), ${typed})`
      : sql`starts_with(${number}, ${typed})`
  })`;
}

/** The ID or a part of it. Everyone writes the strokes and spaces in one in another way. */
function hasOldPaperId(text: string): SQL | undefined {
  const typed = text.replace(/[\s./_-]/g, '').toLowerCase();
  if (typed.length < 2) return undefined;
  return sql`EXISTS (SELECT 1 FROM unnest(${everyPaperId}) paper_id
    WHERE strpos(lower(regexp_replace(paper_id, '[[:space:]./_-]', '', 'g')), ${typed}) > 0)`;
}

/** What phones are compared with: the beginning of an international number, or some of the digits. */
function phoneLike(text: string): string | undefined {
  const digits = text
    .replace(/[\s().-]/g, '')
    .replace(/^00/, '+')
    .replace(/^0/, '+251');
  return /^\+?\d{4,}$/.test(digits) ? digits : undefined;
}

/** Their own phone, or that of the primary guardian, which may be the only one a child has. */
function hasPhone(typed: string): SQL {
  const isIn = (phones: SQL) => sql`EXISTS (
    SELECT 1 FROM unnest(${phones}) AS phone
    WHERE ${typed.startsWith('+') ? sql`starts_with(phone, ${typed})` : sql`strpos(phone, ${typed}) > 0`})`;
  return sql`(${isIn(sql`${person.phones}`)} OR EXISTS (
    SELECT 1 FROM ${familyTie} tie JOIN ${person} guardian ON guardian.id = tie.relative_id
    WHERE tie.person_id = ${person}.id AND tie.is_primary_guardian AND tie.ended_at IS NULL
      AND ${isIn(sql`guardian.phones`)}))`;
}
