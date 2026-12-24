import { Inject, Injectable } from '@nestjs/common';
import { and, or, type SQL, sql } from 'drizzle-orm';
import { Database } from '../../platform/database/database.ts';
import { type Closeness, nameFinder } from './name-finder.ts';
import { person } from './tables.ts';

/** For a query on `person`. */
export interface NameMatch {
  matches: SQL;
  /** The less, the better the names fit. To sort by. */
  distance: SQL<number>;
}

/**
 * Finds people by their names. Which of the names on record a word finds is decided here and not in
 * the database, by the rules in `name-finder.ts`. So nothing about how a name sounds is stored, and a
 * search follows every correction of a name by itself.
 */
@Injectable()
export class NameSearch {
  constructor(@Inject(Database) private readonly database: Database) {}

  /**
   * People of whom every word is in one of the three names, in any order. Two words may also be one
   * name, as Gebre Mariam is for Gebremariam. Undefined if the text cannot be a name.
   */
  async find(text: string): Promise<NameMatch | undefined> {
    const words = text.split(/\s+/).filter((word) => /[a-z]/i.test(word));
    if (words.length === 0 || /\d/.test(text)) return undefined;
    const names = await this.#namesOnRecord();
    const single = words.map((word) => foundBy(word, names));
    const joined = words.slice(1).map((word, index) => foundBy(`${words[index]}${word}`, names));
    const perWord = single.map((found, index) => {
      const ways = [found, joined[index - 1], joined[index]].filter((way) => way !== undefined);
      return best(ways);
    });
    return {
      matches: and(...perWord.map((found) => hasOneOf([...found.keys()])))!,
      distance: sql<number>`(${sql.join(perWord.map(distanceTo), sql` + `)})`,
    };
  }

  /** Each name once. Thousands of people share a few hundred names. */
  async #namesOnRecord(): Promise<string[]> {
    const { givenName, fatherName, grandfatherName } = person;
    const { rows } = await this.database.connection.execute<{ name: string }>(
      sql`SELECT DISTINCT name FROM ${person},
        unnest(ARRAY[${givenName}, ${fatherName}, ${grandfatherName}]) AS name`,
    );
    return rows.map(({ name }) => name);
  }
}

type Found = Map<string, Closeness>;

function foundBy(word: string, names: readonly string[]): Found {
  const closenessOf = nameFinder(word);
  const found: Found = new Map();
  for (const name of names) {
    const closeness = closenessOf(name);
    if (closeness !== undefined) found.set(name, closeness);
  }
  return found;
}

function best(ways: Found[]): Found {
  const all: Found = new Map();
  for (const [name, closeness] of ways.flatMap((way) => [...way])) {
    all.set(name, Math.min(closeness, all.get(name) ?? closeness) as Closeness);
  }
  return all;
}

/** One parameter, however many names there are. */
const hasOneOf = (names: string[]): SQL => {
  const list = sql`ANY(${sql.param(names)}::text[])`;
  return or(
    sql`${person.givenName} = ${list}`,
    sql`${person.fatherName} = ${list}`,
    sql`${person.grandfatherName} = ${list}`,
  )!;
};

function distanceTo(found: Found): SQL {
  const at = (closeness: Closeness) =>
    hasOneOf([...found].filter(([, other]) => other === closeness).map(([name]) => name));
  return sql`CASE WHEN ${at(0)} THEN 0 WHEN ${at(1)} THEN 1 ELSE 2 END`;
}
