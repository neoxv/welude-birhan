import { HttpStatus, Inject, Injectable } from '@nestjs/common';
import type { Access, Permission } from '@wbssms/shared/access';
import type { IsoDate, RecordedDate } from '@wbssms/shared/calendar';
import type { People as PeoplePage, PersonProfile, PersonSummary } from '@wbssms/shared/people';
import {
  and,
  asc,
  count,
  eq,
  inArray,
  isNotNull,
  isNull,
  lte,
  or,
  type SQL,
  sql,
} from 'drizzle-orm';
import { requireAccess } from '../../platform/access.ts';
import { ApiError } from '../../platform/api-error.ts';
import { Clock } from '../../platform/clock.ts';
import { Database } from '../../platform/database/database.ts';
import { isIncomplete, knownColumns, missingDetails } from './completeness.ts';
import { birthDateOf, detailsOf } from './person-details.ts';
import { covers } from './section-periods.ts';
import { standing, Standings } from './standings.ts';
import { person, sectionPeriod } from './tables.ts';

/** Someone as they were on the day asked about. */
export interface PersonOnDay extends PersonSummary {
  /** Null only for someone who is on record for another person, such as a guardian. */
  birthDate: RecordedDate | null;
}

const PAGE_SIZE = 50;

/** How many people a search for one of them offers. More of the name leaves fewer. */
export const OFFERED = 10;

/** Reads people. Except in `requireFor`, the caller decides what the user may see. */
@Injectable()
export class People {
  constructor(
    @Inject(Database) private readonly database: Database,
    @Inject(Clock) private readonly clock: Clock,
    @Inject(Standings) private readonly standings: Standings,
  ) {}

  /**
   * These people by id, with their Section on that day, in the order of their names. Leaves out ids
   * that belong to nobody.
   */
  async byIds(
    ids: readonly string[],
    day: IsoDate = this.clock.today(),
  ): Promise<Map<string, PersonOnDay>> {
    if (ids.length === 0) return new Map();
    const found = await this.#onDay(day)
      .where(inArray(person.id, [...ids]))
      .orderBy(...byName);
    return new Map(found.map((row) => [row.id, personOnDay(row)]));
  }

  /** Everyone who belonged to one of these Sections on that day, ordered by name. */
  async inSections(
    sectionIds: readonly string[],
    day: IsoDate = this.clock.today(),
  ): Promise<PersonOnDay[]> {
    const found = await this.#onDay(day)
      .where(inArray(sectionPeriod.sectionId, [...sectionIds]))
      .orderBy(...byName);
    return found.map(personOnDay);
  }

  /** The first few people with this name, ordered by it. Everyone on record, whether registered or not. */
  async named(name: string): Promise<PersonOnDay[]> {
    const found = await this.#onDay(this.clock.today())
      .where(nameBegins(name))
      .orderBy(...byName)
      .limit(OFFERED);
    return found.map(personOnDay);
  }

  /**
   * The first Learners and Members whose name contains every one of these words, ordered by name.
   * Leaves out people who are on record only for another person.
   */
  async withName(
    words: string,
    { day, sections, limit }: { day: IsoDate; sections: 'all' | readonly string[]; limit: number },
  ): Promise<PersonOnDay[]> {
    const name = sql`lower(concat_ws(' ', ${person.givenName}, ${person.fatherName}, ${person.grandfatherName}))`;
    const found = await this.#onDay(day)
      .where(
        and(
          ...words
            .toLowerCase()
            .split(/\s+/)
            .map((word) => sql`strpos(${name}, ${word}) > 0`),
          sections === 'all'
            ? or(isNotNull(person.learnerFrom), isNotNull(sectionPeriod.sectionId))
            : inArray(sectionPeriod.sectionId, [...sections]),
        ),
      )
      .orderBy(...byName)
      .limit(limit);
    return found.map(personOnDay);
  }

  /** The person with this id, today. Refuses the request if there is none. */
  async require(id: string): Promise<PersonOnDay> {
    const found = (await this.byIds([id])).get(id);
    if (!found) throw notFound();
    return found;
  }

  /**
   * Makes others who lock this person wait until the transaction ends. Call it before reading what a
   * change depends on, so that two changes at the same moment follow each other.
   */
  async lock(id: string): Promise<void> {
    await this.database.connection
      .select({ id: person.id })
      .from(person)
      .where(eq(person.id, id))
      .for('no key update');
  }

  /**
   * The person with this id, today, if the user has the permission for them. Someone limited to some
   * Sections is refused alike for a person elsewhere and for an id that belongs to nobody, so that
   * the answer does not tell who exists.
   */
  async requireFor(access: Access, permission: Permission, id: string): Promise<PersonOnDay> {
    const [found] = await this.requireAllFor(access, permission, [id]);
    return found!;
  }

  /** The same for several people, in the order of their ids. One refusal refuses the request. */
  async requireAllFor(
    access: Access,
    permission: Permission,
    ids: readonly string[],
  ): Promise<PersonOnDay[]> {
    const people = await this.byIds(ids);
    return ids.map((id) => {
      const found = people.get(id);
      requireAccess(access, permission, {
        sectionId: found?.sectionId ?? null,
        ...(found && { personId: id }),
      });
      if (!found) throw notFound();
      return found;
    });
  }

  /** One page of the register, of the whole school or of some Sections. */
  async page(sections: 'all' | readonly string[], page: number): Promise<PeoplePage> {
    const day = this.clock.today();
    const within = sections === 'all' ? undefined : inArray(sectionPeriod.sectionId, [...sections]);
    const items = await this.#onDay(day, { isIncomplete: isIncomplete(day) })
      .where(within)
      .orderBy(...byName)
      .limit(PAGE_SIZE)
      .offset((page - 1) * PAGE_SIZE);
    const [counted] = await this.database.connection
      .select({ total: count() })
      .from(person)
      .leftJoin(sectionPeriod, and(eq(sectionPeriod.personId, person.id), covers(day)))
      .where(within);
    return { items: items.map(personOnDay), total: counted!.total, pageSize: PAGE_SIZE };
  }

  /** Everything that is recorded about a person, for a route that leaves out restricted fields. */
  async profile(id: string): Promise<Required<PersonProfile>> {
    const summary = await this.require(id);
    const [row] = await this.database.connection
      .select(knownColumns)
      .from(person)
      .where(eq(person.id, id));
    return {
      ...summary,
      ...detailsOf(row!),
      missing: missingDetails(row!, this.clock.today()),
    };
  }

  #onDay<T extends Record<string, SQL> = Record<never, SQL>>(day: IsoDate, more?: T) {
    return this.database.connection
      .select({
        id: person.id,
        givenName: person.givenName,
        fatherName: person.fatherName,
        grandfatherName: person.grandfatherName,
        birthDate: person.birthDate,
        birthDatePrecision: person.birthDatePrecision,
        sectionId: sectionPeriod.sectionId,
        isLearner: sql<boolean>`${lte(person.learnerFrom, day)} IS TRUE AND ${isNull(standing.memberNumber)}`,
        ...standing,
        ...(more as T),
      })
      .from(person)
      .leftJoin(sectionPeriod, and(eq(sectionPeriod.personId, person.id), covers(day)))
      .leftJoin(this.standings.on(day), sql`standing.person_id = ${person.id}`);
  }
}

/** That each word begins one of the three names. */
export const nameBegins = (typed: string): SQL | undefined =>
  and(
    ...typed.split(/\s+/).map(
      (word) => sql`(starts_with(lower(${person.givenName}), lower(${word}))
        OR starts_with(lower(${person.fatherName}), lower(${word}))
        OR starts_with(lower(${person.grandfatherName}), lower(${word})))`,
    ),
  );

export const byName = [
  asc(person.givenName),
  asc(person.fatherName),
  asc(person.grandfatherName),
  asc(person.id),
];

const personOnDay = <T extends Parameters<typeof birthDateOf>[0]>({
  birthDate,
  birthDatePrecision,
  ...rest
}: T) => ({ ...rest, birthDate: birthDateOf({ birthDate, birthDatePrecision }) });

const notFound = () =>
  new ApiError(HttpStatus.NOT_FOUND, 'people.person_not_found', 'There is no such person');
