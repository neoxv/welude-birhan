import { HttpStatus, Inject, Injectable } from '@nestjs/common';
import type { Access, Permission } from '@wbssms/shared/access';
import type { IsoDate, RecordedDate } from '@wbssms/shared/calendar';
import type {
  Gender,
  People as PeoplePage,
  PersonProfile,
  PersonSummary,
} from '@wbssms/shared/people';
import {
  and,
  asc,
  count,
  eq,
  gte,
  inArray,
  isNotNull,
  isNull,
  lte,
  or,
  type SQL,
  sql,
} from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import { requireAccess } from '../../platform/access.ts';
import { ApiError } from '../../platform/api-error.ts';
import { Clock } from '../../platform/clock.ts';
import { Database } from '../../platform/database/database.ts';
import { PAGE_SIZE } from '../../platform/pages.ts';
import { isIncomplete, knownColumns, missingDetails } from './completeness.ts';
import { NameSearch } from './name-search.ts';
import { birthDateOf, detailsOf } from './person-details.ts';
import { covers } from './section-periods.ts';
import { standing, Standings } from './standings.ts';
import { familyTie, person, personRecord, sectionPeriod } from './tables.ts';

/** Someone as they were on the day asked about. */
export interface PersonOnDay extends PersonSummary {
  /** Null only for someone who is on record for another person, such as a guardian. */
  birthDate: RecordedDate | null;
}

/** Whom to read, as they are on a day: conditions on `person`, `sectionPeriod` and `standing`. */
interface Wanted {
  where: SQL | undefined;
  order: SQL[];
  day: IsoDate;
}

/** How many people have all of this in common. */
export interface PeopleCounted extends Pick<
  PersonOnDay,
  'sectionId' | 'isLearner' | 'category' | 'status'
> {
  /** Null for those whose gender the user may not see. */
  gender: Gender | null;
  count: number;
}

/** The personal details that a list of many people can show, with the Section of today. */
export interface PersonalInList {
  id: string;
  sectionId: string | null;
  gender: Gender | null;
  birthDate: RecordedDate | null;
  phones: string[];
}

/** Any number that nothing else locks. */
export const MERGE_LOCK = 121;

/** How many people a search for one of them offers. More of the name leaves fewer. */
export const OFFERED = 10;

/** Reads people. Except in `requireFor`, the caller decides what the user may see. */
@Injectable()
export class People {
  constructor(
    @Inject(Database) private readonly database: Database,
    @Inject(Clock) private readonly clock: Clock,
    @Inject(Standings) private readonly standings: Standings,
    @Inject(NameSearch) private readonly names: NameSearch,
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

  /** These people with what tells one from another, for a user who may see all of it. */
  async toCompare(ids: readonly string[]) {
    const people = await this.byIds(ids);
    if (ids.length === 0) return [];
    const guardian = alias(person, 'guardian');
    const details = await this.database.connection
      .select({
        ...{ id: person.id, gender: person.gender, phones: person.phones },
        guardian: {
          givenName: guardian.givenName,
          fatherName: guardian.fatherName,
          grandfatherName: guardian.grandfatherName,
        },
      })
      .from(person)
      .leftJoin(
        familyTie,
        and(
          eq(familyTie.personId, person.id),
          familyTie.isPrimaryGuardian,
          isNull(familyTie.endedAt),
        ),
      )
      .leftJoin(guardian, eq(guardian.id, familyTie.relativeId))
      .where(inArray(person.id, [...ids]));
    return details.map((more) => ({ ...people.get(more.id)!, ...more }));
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

  /**
   * When people belonged to one of these Sections, of all periods that touch these days. For a report
   * on many days, where asking for each day would take too long.
   */
  async periodsInSections(
    sectionIds: readonly string[],
    { from, to }: { from: IsoDate; to: IsoDate },
  ): Promise<{ personId: string; startsOn: IsoDate; endsOn: IsoDate | null }[]> {
    return this.database.connection
      .select({
        personId: sectionPeriod.personId,
        startsOn: sectionPeriod.startsOn,
        endsOn: sectionPeriod.endsOn,
      })
      .from(sectionPeriod)
      .where(
        and(
          inArray(sectionPeriod.sectionId, [...sectionIds]),
          lte(sectionPeriod.startsOn, to),
          or(isNull(sectionPeriod.endsOn), gte(sectionPeriod.endsOn, from)),
        ),
      );
  }

  /**
   * The first few people with this name, or a part of it, in any spelling; the best matches first.
   * Everyone on record, whether registered or not.
   */
  async anyoneNamed(name: string): Promise<PersonOnDay[]> {
    const named = await this.names.find(name);
    if (!named) return [];
    const found = await this.#onDay(this.clock.today())
      .where(named.matches)
      .orderBy(named.distance, ...byName)
      .limit(OFFERED);
    return found.map(personOnDay);
  }

  /**
   * The first Learners and Members with this name, or a part of it, in any spelling; the best matches
   * first. Leaves out people who are on record only for another person.
   */
  async registeredNamed(
    name: string,
    { day, sections, limit }: { day: IsoDate; sections: 'all' | readonly string[]; limit: number },
  ): Promise<PersonOnDay[]> {
    const named = await this.names.find(name);
    if (!named) return [];
    const found = await this.#onDay(day)
      .where(
        and(
          named.matches,
          sections === 'all'
            ? or(isNotNull(person.learnerFrom), isNotNull(sectionPeriod.sectionId))
            : inArray(sectionPeriod.sectionId, [...sections]),
        ),
      )
      .orderBy(named.distance, ...byName)
      .limit(limit);
    return found.map(personOnDay);
  }

  /** The person with this id, today. Refuses the request if there is none. */
  async require(id: string): Promise<PersonOnDay> {
    return (await this.stillThere([id])).get(id)!;
  }

  /**
   * Like `byIds`, for people whom this request has just found. All of them are in the answer: if a
   * record was joined with another one since, it refuses the request.
   */
  async stillThere(ids: readonly string[], day?: IsoDate): Promise<Map<string, PersonOnDay>> {
    const people = await this.byIds(ids, day);
    const gone = ids.find((id) => !people.has(id));
    if (gone) throw await this.whyGone(gone);
    return people;
  }

  /** Why there is no record with this id among those that count. */
  async whyGone(id: string): Promise<ApiError> {
    return (await this.presentIds([id])).has(id) ? merged() : notFound();
  }

  /**
   * Makes others who lock one of these people wait until the transaction ends. Call it before reading
   * what a change depends on, so that two changes at the same moment follow each other. It refuses
   * the request if a record was joined with another one, also if that happened while it waited.
   */
  async lock(...ids: string[]): Promise<void> {
    const locked = await this.lockPresent(ids);
    if (ids.every((id) => locked.has(id))) return;
    const present = await this.presentIds(ids);
    if (ids.some((id) => present.has(id) && present.get(id) !== id)) throw merged();
  }

  /** The same, but gives the ids that are on record, for a caller who can go on without the others. */
  async lockPresent(ids: readonly string[]): Promise<Set<string>> {
    const locked = await this.database.connection
      .select({ id: person.id })
      .from(person)
      .where(inArray(person.id, [...ids]))
      // In the same order everywhere, so that two changes never wait for each other.
      .orderBy(asc(person.id))
      .for('no key update');
    return new Set(locked.map(({ id }) => id));
  }

  /**
   * Under which id each of these people is on record now: another one if two records were joined.
   * Leaves out ids that belong to nobody. Ask with ids that were stored or sent earlier.
   */
  async presentIds(ids: readonly string[]): Promise<Map<string, string>> {
    if (ids.length === 0) return new Map();
    const found = await this.database.connection
      .select({ id: personRecord.id, mergedInto: personRecord.mergedInto })
      .from(personRecord)
      .where(inArray(personRecord.id, [...ids]));
    return new Map(found.map(({ id, mergedInto }) => [id, mergedInto ?? id]));
  }

  /** The same for one person. An id that belongs to nobody stays as it is. */
  async presentId(id: string): Promise<string> {
    return (await this.presentIds([id])).get(id) ?? id;
  }

  /** Every id under which this person is or was on record, for what is never changed, such as a log. */
  async everyIdOf(id: string): Promise<string[]> {
    const present = await this.presentId(id);
    const others = await this.database.connection
      .select({ id: personRecord.id })
      .from(personRecord)
      .where(eq(personRecord.mergedInto, present));
    return [present, ...others.map((other) => other.id)];
  }

  /**
   * Lets no two records be joined until the transaction ends. Whatever records something about people
   * begins with this, unless it locks them: otherwise it could be stored for a record that has just
   * been joined with another. Call it before `lock`, and ask for the people after it.
   */
  async holdOffMerges(): Promise<void> {
    await this.database.connection.execute(sql`SELECT pg_advisory_xact_lock_shared(${MERGE_LOCK})`);
  }

  /**
   * The person with this id, today, if the user has the permission for them. Someone limited to some
   * Sections is refused alike for a person elsewhere and for an id that belongs to nobody, so that
   * the answer does not tell who exists. If the record was joined with another one, the request is
   * refused by the access to that one.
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
    const missing = ids.filter((id) => !people.has(id));
    const present = await this.presentIds(missing);
    const joinedWith = await this.byIds([...present.values()]);
    return ids.map((id) => {
      const found = people.get(id);
      const other = joinedWith.get(present.get(id) ?? '');
      const known = found ?? other;
      requireAccess(access, permission, {
        sectionId: known?.sectionId ?? null,
        ...(known && { personId: known.id }),
      });
      if (found) return found;
      throw other ? merged() : notFound();
    });
  }

  /** One page of everyone of whom `where` holds. For `PeopleFinder`, which knows who may see whom. */
  async page({ where, order, page, day }: Wanted & { page: number }): Promise<PeoplePage> {
    const items = await this.#onDay(day, {
      isIncomplete: isIncomplete(day, await this.standings.deaths()),
    })
      .where(where)
      .orderBy(...order)
      .limit(PAGE_SIZE)
      .offset((page - 1) * PAGE_SIZE);
    const [counted] = await this.database.connection
      .select({ total: count() })
      .from(this.#onDay(day).where(where).as('wanted'));
    return { items: items.map(personOnDay), total: counted!.total, pageSize: PAGE_SIZE };
  }

  /** Everyone of whom `where` holds. For `PeopleFinder` too. */
  async all({ where, order, day }: Wanted): Promise<PersonOnDay[]> {
    const found = await this.#onDay(day)
      .where(where)
      .orderBy(...order);
    return found.map(personOnDay);
  }

  /** Counts everyone of whom `where` holds, and tells the gender only of those of whom `mayKnow` does. */
  async count({
    where,
    mayKnow = sql`true`,
    day,
  }: Omit<Wanted, 'order'> & { mayKnow: SQL | undefined }): Promise<PeopleCounted[]> {
    return this.database.connection
      .select({
        sectionId: sectionPeriod.sectionId,
        isLearner: isLearnerOn(day),
        category: standing.category,
        status: standing.status,
        gender: sql<Gender | null>`CASE WHEN ${mayKnow} THEN ${person.gender} END`,
        count: count(),
      })
      .from(person)
      .leftJoin(sectionPeriod, sectionOn(day))
      .leftJoin(this.standings.on(day), ofPerson)
      .where(where)
      .groupBy(sql`1, 2, 3, 4, 5`);
  }

  /** For `PeopleFinder`, which leaves out what the user may not see. */
  async personalInList(ids: readonly string[]): Promise<PersonalInList[]> {
    if (ids.length === 0) return [];
    const found = await this.database.connection
      .select({
        id: person.id,
        sectionId: sectionPeriod.sectionId,
        gender: person.gender,
        birthDate: person.birthDate,
        birthDatePrecision: person.birthDatePrecision,
        phones: person.phones,
      })
      .from(person)
      .leftJoin(sectionPeriod, sectionOn(this.clock.today()))
      .where(inArray(person.id, [...ids]));
    return found.map(personOnDay);
  }

  /** Everything that is recorded about a person, for a route that leaves out restricted fields. */
  async profile(id: string): Promise<Required<PersonProfile>> {
    const summary = await this.require(id);
    const [row] = await this.database.connection
      .select(knownColumns(await this.standings.deaths()))
      .from(person)
      .where(eq(person.id, id));
    if (!row) throw await this.whyGone(id);
    return {
      ...summary,
      ...detailsOf(row),
      missing: missingDetails(row, this.clock.today()),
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
        isLearner: isLearnerOn(day),
        ...standing,
        ...(more as T),
      })
      .from(person)
      .leftJoin(sectionPeriod, sectionOn(day))
      .leftJoin(this.standings.on(day), ofPerson);
  }
}

// To join the Section and the standing that someone had on a day.
const sectionOn = (day: IsoDate) => and(eq(sectionPeriod.personId, person.id), covers(day));
const ofPerson = sql`standing.person_id = ${person.id}`;

const isLearnerOn = (day: IsoDate) =>
  sql<boolean>`${lte(person.learnerFrom, day)} IS TRUE AND ${isNull(standing.memberNumber)}`;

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

/** The profile leads from the old address to the present one, so opening it again helps. */
const merged = () =>
  new ApiError(
    HttpStatus.CONFLICT,
    'people.merged',
    'The record was joined with another one of the same person. Open it again',
  );
