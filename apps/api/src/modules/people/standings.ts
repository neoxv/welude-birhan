import { Injectable } from '@nestjs/common';
import type { IsoDate, RecordedDate } from '@wbssms/shared/calendar';
import type { Category, Status } from '@wbssms/shared/standing';
import { type SQL, sql } from 'drizzle-orm';

/**
 * Gives a query with the standing of every Member on a day: the columns `person_id`,
 * `member_number`, `old_paper_id`, `category` and `status`, and one row for each Member. The lists
 * `other_numbers` and `other_paper_ids` hold what they had before two records of them were joined. It
 * is joined to the people, so it must be one that the database can plan together with them.
 */
export type StandingSource = (day: IsoDate) => SQL;

/** Whether someone's Category today is one that people of this birth date have. */
export type AgeRule = (personId: string, birthDate: RecordedDate) => Promise<boolean>;

/**
 * What a Membership says about people. It belongs to the membership module, which depends on this one
 * and so cannot be asked: it registers a source and a rule here instead. The people module does not
 * know where the rows come from, only what is in them, and can show, sort and filter by them in one
 * query.
 */
@Injectable()
export class Standings {
  #source: StandingSource | undefined;
  #ageRule: AgeRule | undefined;

  /** Called once, in the constructor of a service of the membership module. */
  register(source: StandingSource, ageRule: AgeRule): void {
    if (this.#source) throw new Error('The standing of people is registered twice');
    this.#source = source;
    this.#ageRule = ageRule;
  }

  /** To join as `standing`, on `standing.person_id`. */
  on(day: IsoDate): SQL {
    if (!this.#source) throw new Error('No module has registered the standing of people');
    return sql`(${this.#source(day)}) AS standing`;
  }

  /** Whether a birth date fits the Category that someone has today. Any fits whoever has none. */
  async fitsCategory(personId: string, birthDate: RecordedDate): Promise<boolean> {
    if (!this.#ageRule) throw new Error('No module has registered the standing of people');
    return this.#ageRule(personId, birthDate);
  }
}

/** The columns of the join, to select or to filter by. All are null for whoever is not a Member. */
export const standing = {
  memberNumber: sql<string | null>`standing.member_number`,
  category: sql<Category | null>`standing.category`,
  status: sql<Status | null>`standing.status`,
};

/** To search by, as lists that may be empty. They are not shown. */
export const everyNumber = sql`(standing.member_number || standing.other_numbers)`;
export const everyPaperId = sql`(standing.old_paper_id || standing.other_paper_ids)`;
