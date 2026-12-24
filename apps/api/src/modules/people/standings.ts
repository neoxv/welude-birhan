import { Injectable } from '@nestjs/common';
import type { IsoDate, RecordedDate } from '@wbssms/shared/calendar';
import type { Category, Status } from '@wbssms/shared/standing';
import { type SQL, sql, type SQLWrapper } from 'drizzle-orm';

/**
 * Gives a query with the standing of every Member on a day: the columns `person_id`,
 * `member_number`, `old_paper_id`, `category` and `status`, and one row for each Member. It is joined
 * to the people, so it must be one that the database can plan together with them.
 */
export type StandingSource = (day: IsoDate) => SQL;

/**
 * A query with the columns `person_id`, `member_number` and `old_paper_id`: every number and paper ID
 * that leads to someone, also what they had before two records of them were joined.
 */
export type NumberSource = SQL;

/** Whether someone's Category today is one that people of this birth date have. */
export type AgeRule = (personId: string, birthDate: RecordedDate) => Promise<boolean>;

/** The day on which each of these people died, of those who are recorded as dead. */
export type Deaths = (personIds: readonly string[]) => Promise<Map<string, IsoDate>>;

/**
 * What a Membership says about people. It belongs to the membership module, which depends on this one
 * and so cannot be asked: it registers a source and a rule here instead. The people module does not
 * know where the rows come from, only what is in them, and can show, sort and filter by them in one
 * query.
 */
@Injectable()
export class Standings {
  #source: StandingSource | undefined;
  #numbers: NumberSource | undefined;
  #ageRule: AgeRule | undefined;
  #deaths: Deaths | undefined;

  /** Called once, in the constructor of a service of the membership module. */
  register(source: StandingSource, numbers: NumberSource, ageRule: AgeRule, deaths: Deaths): void {
    if (this.#source) throw new Error('The standing of people is registered twice');
    this.#source = source;
    this.#numbers = numbers;
    this.#ageRule = ageRule;
    this.#deaths = deaths;
  }

  /** To join as `standing`, on `standing.person_id`. */
  on(day: IsoDate): SQL {
    if (!this.#source) throw new Error('No module has registered the standing of people');
    return sql`(${this.#source(day)}) AS standing`;
  }

  /**
   * Whether one of the numbers of a person fulfils the condition, which names them as `numbers`. They
   * are searched once and not for each person: the database cannot tell how many will be found.
   */
  hasNumber(personId: SQLWrapper, condition: SQL): SQL {
    if (!this.#numbers) throw new Error('No module has registered the standing of people');
    return sql`(${standing.memberNumber} IS NOT NULL AND ${personId} IN (
      SELECT numbers.person_id FROM (${this.#numbers}) AS numbers WHERE ${condition}))`;
  }

  /** Whether a birth date fits the Category that someone has today. Any fits whoever has none. */
  async fitsCategory(personId: string, birthDate: RecordedDate): Promise<boolean> {
    if (!this.#ageRule) throw new Error('No module has registered the standing of people');
    return this.#ageRule(personId, birthDate);
  }

  /** When these people died, as far as anyone recorded it. Leaves out everyone else. */
  async deathsOf(personIds: readonly string[]): Promise<Map<string, IsoDate>> {
    if (!this.#deaths) throw new Error('No module has registered the standing of people');
    return this.#deaths(personIds);
  }
}

/** The columns of the join, to select or to filter by. All are null for whoever is not a Member. */
export const standing = {
  memberNumber: sql<string | null>`standing.member_number`,
  category: sql<Category | null>`standing.category`,
  status: sql<Status | null>`standing.status`,
};
