import { HttpStatus, Inject, Injectable } from '@nestjs/common';
import type { Access, Permission } from '@wbssms/shared/access';
import { type IsoDate, yearsBefore } from '@wbssms/shared/calendar';
import { paperIdKey } from '@wbssms/shared/membership';
import type { People as PeoplePage } from '@wbssms/shared/people';
import {
  personalFilters,
  type PeopleFilters,
  type PeopleSearch,
  type PeopleSearchPage,
} from '@wbssms/shared/people-search';
import { and, eq, exists, gt, inArray, isNotNull, lte, or, type SQL, sql } from 'drizzle-orm';
import { alias, QueryBuilder } from 'drizzle-orm/pg-core';
import { NoAccess } from '../../platform/access.ts';
import { ApiError } from '../../platform/api-error.ts';
import { Clock } from '../../platform/clock.ts';
import { isIncomplete } from './completeness.ts';
import { isFormerLearnerOn, isLearnerOn } from './learners.ts';
import { NameSearch } from './name-search.ts';
import {
  byName,
  People,
  type PeopleCounted,
  type PersonalInList,
  type PersonOnDay,
} from './people.ts';
import { covers } from './section-periods.ts';
import { standing, Standings } from './standings.ts';
import { familyTie, person, sectionPeriod } from './tables.ts';

/** Which people a question is about, besides the search. */
interface About {
  /** Limits them to the Sections in which the user has this permission, such as `reports.view`. */
  needs: Permission;
  /** Today, if left out. */
  day?: IsoDate | undefined;
  /** Leaves out whoever was neither a Learner nor a Member on the day, such as a guardian. */
  registeredOnly?: boolean;
}

const KNOW = 'personal_details.view';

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
    @Inject(Standings) private readonly standings: Standings,
  ) {}

  /** One page: the best matches of a text first, and then by name. In the register, that is today. */
  async page(
    { page, ...search }: PeopleSearchPage,
    access: Access,
    about: Partial<About> = {},
  ): Promise<PeoplePage> {
    const day = about.day ?? this.clock.today();
    const { where, order } = await this.#query(search, access, {
      needs: 'basic_details.view',
      ...about,
    });
    return this.people.page({ where, order, page, day });
  }

  /** Everyone whom the page would find, ordered by name, as they were on the day. */
  async all(search: PeopleSearch, access: Access, about: About): Promise<PersonOnDay[]> {
    const { where } = await this.#query(search, access, about);
    return this.people.all({ where, order: byName, day: about.day ?? this.clock.today() });
  }

  /** The same people, counted and not named. */
  async count(search: PeopleSearch, access: Access, about: About): Promise<PeopleCounted[]> {
    const { where, mayKnow } = await this.#query(search, access, about);
    return this.people.count({ where, mayKnow, day: about.day ?? this.clock.today() });
  }

  /**
   * Every Learner and Member of the school on a day, for whoever may see totals but no names. The
   * caller checks that. It takes no search, because a total of one or none would then answer a
   * question about a person, such as whether the Member with this number is suspended.
   */
  async countSchool(day: IsoDate): Promise<PeopleCounted[]> {
    return this.people.count({ where: isRegistered(day), mayKnow: undefined, day });
  }

  /**
   * Gender, birth date and phones of these people as they are on record now, by id. Leaves out those
   * whose personal details the user may not see. Whoever shows them calls `PersonalViews`.
   */
  async personalDetails(
    ids: readonly string[],
    access: Access,
  ): Promise<Map<string, PersonalInList>> {
    const details = await this.people.personalInList(ids);
    return new Map(details.filter((one) => access.may(KNOW, one)).map((one) => [one.id, one]));
  }

  async #query(
    { text, ...filters }: PeopleSearch,
    access: Access,
    { needs, day = this.clock.today(), registeredOnly = false }: About,
  ): Promise<{ where: SQL | undefined; order: SQL[]; mayKnow: SQL | undefined }> {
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
    if (isPersonal && !access.mayAnywhere(KNOW)) {
      throw new NoAccess([KNOW]);
    }
    const today = this.clock.today();
    const known = access.sections(KNOW);
    const mayKnow = day === today ? isInOneOf(known) : isInOneOfToday(known, today);
    const found = text === undefined ? undefined : await this.#matching(text, mayKnow);
    return {
      where: and(
        isInOneOf(access.sections('basic_details.view')),
        isInOneOf(access.sections(needs)),
        isPersonal ? mayKnow : undefined,
        registeredOnly ? isRegistered(day) : undefined,
        ...conditionsOf(filters, day),
        filters.profile && isIncomplete(day, await this.standings.deaths()),
        found?.matches,
      ),
      mayKnow,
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
        ...[memberNumberLike(text), oldPaperIdLike(text)].map(
          (condition) => condition && this.standings.hasNumber(person.id, condition),
        ),
        phone === undefined ? undefined : and(mayKnow, hasPhone(phone)),
      ) ?? sql`false`;
    return { matches, distance: name?.distance };
  }
}

/** Whether they belong to one of these Sections on the day. True without a condition for all. */
const isInOneOf = (sections: 'all' | readonly string[]): SQL | undefined =>
  sections === 'all' ? undefined : inArray(sectionPeriod.sectionId, [...sections]);

/**
 * Whether they belong to one of these Sections now. Personal details are those on record today, so
 * whoever has moved on is not known to their former Section, also in a report about the past.
 */
const isInOneOfToday = (sections: 'all' | readonly string[], today: IsoDate) => {
  if (sections === 'all') return undefined;
  const now = alias(sectionPeriod, 'section_now');
  return exists(
    new QueryBuilder()
      .select({ id: now.id })
      .from(now)
      .where(
        and(eq(now.personId, person.id), covers(today, now), inArray(now.sectionId, [...sections])),
      ),
  );
};

const isMember = isNotNull(standing.memberNumber);

/** Whether they were a Learner or a Member on the day, and not only on record for somebody else. */
const isRegistered = (day: IsoDate) => or(isMember, isLearnerOn(day));

const ofKind: Record<NonNullable<PeopleFilters['kind']>, (day: IsoDate) => SQL> = {
  member: () => isMember,
  learner: isLearnerOn,
  former_learner: isFormerLearnerOn,
};

function conditionsOf(filters: PeopleFilters, day: IsoDate): (SQL | undefined)[] {
  const { sectionId, kind, category, status, minAge, maxAge } = filters;
  const { gender, educationLevelId, occupationId, employmentId } = filters;
  return [
    sectionId && eq(sectionPeriod.sectionId, sectionId),
    kind && ofKind[kind](day),
    category && eq(standing.category, category),
    status && eq(standing.status, status),
    // By the estimate, if a birth date is approximate, like the age that a profile shows.
    minAge === undefined ? undefined : lte(person.birthDate, yearsBefore(day, minAge)),
    maxAge === undefined ? undefined : gt(person.birthDate, yearsBefore(day, maxAge + 1)),
    gender && eq(person.gender, gender),
    educationLevelId && eq(person.educationLevelId, educationLevelId),
    occupationId && eq(person.occupationId, occupationId),
    employmentId && eq(person.employmentId, employmentId),
  ].map((condition) => condition || undefined);
}

/**
 * The whole number or its beginning, with the letter of the Section or without. Also a number that
 * they had before two records of them were joined.
 */
function memberNumberLike(text: string): SQL | undefined {
  const typed = text.replace(/[\s-]/g, '').toUpperCase();
  if (!/^[A-Z]?\d{2,}$/.test(typed)) return undefined;
  const number = sql`replace(numbers.member_number, '-', '')`;
  return /^\d/.test(typed)
    ? sql`starts_with(substr(${number}, 2), ${typed})`
    : sql`starts_with(${number}, ${typed})`;
}

/** The ID or a part of it, compared as by `paperIdKey`. */
function oldPaperIdLike(text: string): SQL | undefined {
  const typed = paperIdKey(text);
  if (typed.length < 2) return undefined;
  return sql`strpos(lower(regexp_replace(numbers.old_paper_id, '[[:space:]./_-]', '', 'g')), ${typed}) > 0`;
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
