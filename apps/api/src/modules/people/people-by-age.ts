import { Inject, Injectable } from '@nestjs/common';
import type { IsoDate } from '@wbssms/shared/calendar';
import type { Category } from '@wbssms/shared/standing';
import { and, eq, inArray, lte, type SQL, sql } from 'drizzle-orm';
import { Database } from '../../platform/database/database.ts';
import { byName, People, type PersonOnDay } from './people.ts';
import { covers } from './section-periods.ts';
import { standing, Standings } from './standings.ts';
import { person, sectionPeriod } from './tables.ts';

type SectionIds = 'all' | readonly string[];

/**
 * Finds people whose age calls for something. Terminated Members are never among them. The caller
 * decides whom the user may see: `sections` leaves out everyone who belongs to another Section or to
 * none, and `all` leaves out nobody.
 */
@Injectable()
export class PeopleByAge {
  constructor(
    @Inject(Database) private readonly database: Database,
    @Inject(People) private readonly people: People,
    @Inject(Standings) private readonly standings: Standings,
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
    const found = await this.#onDay(day, {})
      .where(
        and(
          lte(person.birthDate, birthDate),
          inArray(standing.category, [...categories]),
          isPresent(sections),
        ),
      )
      .orderBy(...byName);
    const people = await this.people.byIds(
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

const isPresent = (sections: SectionIds) =>
  and(
    sql`${standing.status} IS DISTINCT FROM 'terminated'`,
    sections === 'all' ? undefined : inArray(sectionPeriod.sectionId, [...sections]),
  );
