import { Inject, Injectable } from '@nestjs/common';
import { type IsoDate, yearsBefore } from '@wbssms/shared/calendar';
import type { Category } from '@wbssms/shared/standing';
import { and, eq, gt, inArray, lte, not, or, type SQL, sql } from 'drizzle-orm';
import { Database } from '../../platform/database/database.ts';
import { Sections } from '../settings/index.ts';
import { isMinorOn, knownColumns } from './completeness.ts';
import { isFormerLearnerOn } from './learners.ts';
import { byName, People, type PersonOnDay } from './people.ts';
import { covers } from './section-periods.ts';
import { standing, Standings } from './standings.ts';
import { person, sectionPeriod } from './tables.ts';

type SectionIds = 'all' | readonly string[];

interface Misplaced {
  id: string;
  /** Null if no Section has their age. */
  fittingSectionId: string | null;
}

/**
 * Finds people whose age calls for something. Terminated Members and former Learners are never among
 * them. The caller decides whom the user may see: `sections` leaves out everyone who belongs to
 * another Section or to none, and `all` leaves out nobody.
 */
@Injectable()
export class PeopleByAge {
  constructor(
    @Inject(Database) private readonly database: Database,
    @Inject(People) private readonly people: People,
    @Inject(Standings) private readonly standings: Standings,
    @Inject(Sections) private readonly sections: Sections,
  ) {}

  /** Members of these Categories who are recorded as born by a day, ordered by name. */
  async membersBornBy(
    birthDate: IsoDate,
    {
      categories,
      sections,
      day,
    }: { categories: readonly Category[]; sections: SectionIds; day: IsoDate },
  ): Promise<PersonOnDay[]> {
    const isMeant = and(
      lte(person.birthDate, birthDate),
      inArray(standing.category, [...categories]),
    );
    return this.#members(isMeant, sections, day);
  }

  /** Members who are recorded as born after the day that goes with their Category, by name. */
  async membersBornAfter(
    birthDates: Record<Category, IsoDate>,
    { sections, day }: { sections: SectionIds; day: IsoDate },
  ): Promise<PersonOnDay[]> {
    const isMeant = or(
      ...Object.entries(birthDates).map(([category, birthDate]) =>
        and(eq(standing.category, category as Category), gt(person.birthDate, birthDate)),
      ),
    );
    return this.#members(isMeant, sections, day);
  }

  /**
   * Learners and Members whose Section does not have their age on this day, with the one that does,
   * ordered by name. An approximate birth date counts by its estimate, as in registration. A child
   * too young for any Section fits as long as they have none.
   */
  async outsideSection(sections: SectionIds, day: IsoDate): Promise<Misplaced[]> {
    const bands = (await this.sections.on(day)).map(
      ({ id, minAge, maxAge }) =>
        sql`WHEN ${and(
          lte(person.birthDate, yearsBefore(day, minAge)),
          maxAge === null ? undefined : gt(person.birthDate, yearsBefore(day, maxAge + 1)),
        )} THEN ${id}::uuid`,
    );
    const fitting = sql<string | null>`CASE ${sql.join(bands, sql` `)} END`;
    return this.#onDay(day, { fittingSectionId: fitting })
      .where(
        and(
          lte(person.learnerFrom, day),
          sql`${sectionPeriod.sectionId} IS DISTINCT FROM ${fitting}`,
          isPresent(sections, day),
        ),
      )
      .orderBy(...byName);
  }

  /** Learners and Members under 18 whose primary guardian cannot answer for them, by name. */
  async withoutGuardian(sections: SectionIds, day: IsoDate): Promise<PersonOnDay[]> {
    const { primaryGuardian } = knownColumns(await this.standings.deaths());
    const isMeant = and(lte(person.learnerFrom, day), isMinorOn(day), not(primaryGuardian));
    return this.#members(isMeant, sections, day);
  }

  async #members(
    isMeant: SQL | undefined,
    sections: SectionIds,
    day: IsoDate,
  ): Promise<PersonOnDay[]> {
    const found = await this.#onDay(day, {})
      .where(and(isMeant, isPresent(sections, day)))
      .orderBy(...byName);
    const people = await this.people.stillThere(
      found.map(({ id }) => id),
      day,
    );
    return found.map(({ id }) => people.get(id)!);
  }

  #onDay<T extends Record<string, SQL>>(day: IsoDate, more: T) {
    return this.database.connection
      .select({ id: person.id, ...more })
      .from(person)
      .leftJoin(sectionPeriod, and(eq(sectionPeriod.personId, person.id), covers(day)))
      .leftJoin(this.standings.on(day), sql`standing.person_id = ${person.id}`);
  }
}

const isPresent = (sections: SectionIds, day: IsoDate) =>
  and(
    sql`${standing.status} IS DISTINCT FROM 'terminated'`,
    not(isFormerLearnerOn(day)),
    sections === 'all' ? undefined : inArray(sectionPeriod.sectionId, [...sections]),
  );
