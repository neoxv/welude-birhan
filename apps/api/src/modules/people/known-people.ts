import { type RecordedDate, toEthiopian } from '@wbssms/shared/calendar';
import type { DuplicateReason } from '@wbssms/shared/duplicates';
import type { Names } from '@wbssms/shared/people';
import { areAlike, beginningsOf, type Part, partsOf, soundAlike, soundKey } from './sounds.ts';

/** All that duplicates are found by. */
export interface Someone extends Names {
  birthDate: RecordedDate | null;
  /** Their own. */
  phones: readonly string[];
  /** Of their primary guardian. */
  guardianPhones: readonly string[];
}

export interface Match {
  id: string;
  reasons: DuplicateReason[];
}

/** Names with what is compared again and again. */
interface ComparedNames extends Names {
  /** Each of them as it sounds. */
  parts: readonly [Part[], Part[], Part[]];
  /** The consonants of the three names, one after the other. */
  key: string;
  /** The same for each name, sorted. */
  anyOrder: string;
}

/** The rest of what is compared. */
interface Details {
  birth: { date: RecordedDate; year: number } | null;
  /** Their own and those of their guardian. As numbers, which are compared much faster than texts. */
  phones: readonly number[];
}
interface Known extends Details {
  id: string;
  someone: Someone;
  /** Who was added first has the lowest. The people of `Namesakes` are in this order. */
  place: number;
}

/** Everyone with the very same names, which are compared only once for all of them. */
interface Namesakes {
  names: ComparedNames;
  people: Known[];
}

/** Why these two may be the same person. Empty if they are not alike. */
export function reasonsBetween(one: Someone, other: Someone): DuplicateReason[] {
  const names = compareNames(comparedNames(one), comparedNames(other));
  return (names && reasonsFor(names, detailsOf(one), detailsOf(other))) ?? [];
}

/**
 * Finds people who may be the same. It holds everyone in memory, so that thousands of rows can be
 * compared with the register and with each other in a second or two.
 */
export class KnownPeople {
  #added = 0;
  readonly #people = new Map<string, Known>();
  readonly #namesakes = new Map<string, Namesakes>();
  readonly #byBeginning = new Map<string, Namesakes[]>();
  readonly #byAnyOrder = new Map<string, Namesakes[]>();

  /**
   * Adds someone, so that whoever comes next is compared with them too. If they are there already,
   * this takes the place of what was known about them.
   */
  add(id: string, someone: Someone): void {
    const before = this.#people.get(id);
    if (before) {
      const { people } = this.#namesakesWith(before.someone);
      people.splice(people.indexOf(before), 1);
    }
    const known = { id, someone, place: this.#added++, ...detailsOf(someone) };
    this.#people.set(id, known);
    this.#namesakesWith(someone).people.push(known);
  }

  get(id: string): Someone | undefined {
    return this.#people.get(id)?.someone;
  }

  /**
   * Whom someone new may be, the most alike first, but not more than `most`. Of those in `asRelatives`
   * only the names and their own phones are compared, for a user who may know no more about them.
   */
  matchesOf(
    someone: Someone,
    asRelatives: ReadonlySet<string> = new Set(),
    most = Number.POSITIVE_INFINITY,
  ): Match[] {
    const newcomer = detailsOf(someone);
    // By how many reasons there are. Only of those who are returned the reasons are written down,
    // because a row that was copied down a whole sheet resembles thousands.
    const alike: { names: NamesReason; known: Known; details: Details }[][] = [[], [], [], []];
    for (const { names, people } of this.#alikeInName(someone)) {
      const found = [0, 0, 0, 0];
      for (const known of people) {
        const details = asRelatives.has(known.id)
          ? { birth: null, phones: numbersOf(known.someone.phones) }
          : known;
        const strength = strengthOf(names, newcomer, details);
        // Of namesakes who are equally alike, nobody after these can be among those returned.
        if (strength === 0 || found[strength]! >= most) continue;
        found[strength]! += 1;
        alike[strength]!.push({ names, known, details });
        if (found[MOST_REASONS]! >= most) break;
      }
    }
    const matches: Match[] = [];
    for (const group of alike.reverse()) {
      if (matches.length >= most) break;
      group.sort((a, b) => a.known.place - b.known.place);
      for (const { names, known, details } of group.slice(0, most - matches.length)) {
        matches.push({ id: known.id, reasons: reasonsFor(names, newcomer, details)! });
      }
    }
    return matches;
  }

  /** Everyone whose names are alike, whatever else is known. */
  namesakesOf(someone: Someone): string[] {
    return [...this.#alikeInName(someone)].flatMap(({ people }) => people.map(({ id }) => id));
  }

  *#alikeInName(someone: Names): Generator<{ names: NamesReason; people: readonly Known[] }> {
    const newcomer = comparedNames(someone);
    const candidates = new Set(
      [
        ...beginningsOf(newcomer.givenName).map((beginning) => this.#byBeginning.get(beginning)),
        this.#byAnyOrder.get(newcomer.anyOrder),
      ].flatMap((group) => group ?? []),
    );
    for (const { names, people } of candidates) {
      const reason = compareNames(newcomer, names);
      if (reason) yield { names: reason, people };
    }
  }

  #namesakesWith(someone: Names): Namesakes {
    const key = namesOf(someone).join('|');
    const before = this.#namesakes.get(key);
    if (before) return before;
    const namesakes: Namesakes = { names: comparedNames(someone), people: [] };
    this.#namesakes.set(key, namesakes);
    for (const beginning of beginningsOf(someone.givenName)) {
      collect(this.#byBeginning, beginning, namesakes);
    }
    collect(this.#byAnyOrder, namesakes.names.anyOrder, namesakes);
    return namesakes;
  }

  /** Every two of them who may be the same person. */
  *pairs(): Generator<{ ids: [string, string]; reasons: DuplicateReason[] }> {
    for (const known of this.#people.values()) {
      for (const { id, reasons } of this.matchesOf(known.someone)) {
        if (known.id < id) yield { ids: [known.id, id], reasons };
      }
    }
  }
}

/** The names, the birth and a phone. */
const MOST_REASONS = 3;

type NamesReason = 'same_names' | 'reordered_names' | 'given_and_father_names';

/**
 * The rule. A name alone is not enough, for many people share one, and neither is a phone, which a
 * whole family may share. So brothers and sisters, whose given names differ, never match.
 */
function reasonsFor(
  names: NamesReason,
  one: Details,
  other: Details,
): DuplicateReason[] | undefined {
  const birth = compareBirths(one.birth, other.birth);
  const samePhone = shareOne(one.phones, other.phones);
  const sameBirth = birth === 'birth_date' || birth === 'birth_year';
  if (!isProbable(names, birth, samePhone)) return undefined;
  return [names, ...(sameBirth ? [birth] : []), ...(samePhone ? (['phone'] as const) : [])];
}

/** How many reasons there are, without writing them down. */
function strengthOf(names: NamesReason, one: Details, other: Details): number {
  const birth = compareBirths(one.birth, other.birth);
  const samePhone = shareOne(one.phones, other.phones);
  if (!isProbable(names, birth, samePhone)) return 0;
  return 1 + (birth === 'birth_date' || birth === 'birth_year' ? 1 : 0) + (samePhone ? 1 : 0);
}

function isProbable(names: NamesReason, birth: BirthsCompared, samePhone: boolean): boolean {
  switch (names) {
    case 'same_names':
      // With a phone in common, the birth date was more likely mistaken than the person.
      return birth !== 'different' || samePhone;
    case 'reordered_names':
      // A child can have the names of its father and grandfather in another order.
      return birth === 'birth_date' || birth === 'birth_year';
    case 'given_and_father_names':
      return birth === 'birth_date' || (samePhone && birth !== 'different');
  }
}

function shareOne(some: readonly number[], others: readonly number[]): boolean {
  for (const phone of some) if (others.includes(phone)) return true;
  return false;
}

function compareNames(one: ComparedNames, other: ComparedNames): NamesReason | undefined {
  const [given, father, grandfather] = one.parts;
  const [otherGiven, otherFather, otherGrandfather] = other.parts;
  if (areAlike(given, otherGiven) && areAlike(father, otherFather)) {
    return areAlike(grandfather, otherGrandfather) ? 'same_names' : 'given_and_father_names';
  }
  if (isDividedDifferently(one, other)) return 'same_names';
  return one.anyOrder === other.anyOrder && isReordered(one, other) ? 'reordered_names' : undefined;
}

const namesOf = ({ givenName, fatherName, grandfatherName }: Names) =>
  [givenName, fatherName, grandfatherName] as const;

function comparedNames(someone: Names): ComparedNames {
  const [givenName, fatherName, grandfatherName] = namesOf(someone);
  const keys = [givenName, fatherName, grandfatherName].map(soundKey);
  return {
    ...{ givenName, fatherName, grandfatherName },
    parts: [partsOf(givenName), partsOf(fatherName), partsOf(grandfatherName)],
    key: keys.join('').replaceAll("'", ''),
    anyOrder: keys.sort().join(' '),
  };
}

const detailsOf = ({ birthDate, phones, guardianPhones }: Someone): Details => ({
  birth: birthDate && { date: birthDate, year: toEthiopian(birthDate.date).year },
  phones: numbersOf([...phones, ...guardianPhones]),
});

/** Exact, because an international number has at most 15 digits. */
const numbersOf = (phones: readonly string[]): number[] => phones.map(Number);

/**
 * Whether the names follow each other in the same way, but a name of two words was taken for two
 * names: Haile, Mariam, Bekele and Haile Mariam, Bekele, Tesfaye.
 */
function isDividedDifferently(one: ComparedNames, other: ComparedNames): boolean {
  if (!one.key.startsWith(other.key) && !other.key.startsWith(one.key)) return false;
  const [a, b] = [one, other].map((someone) => namesOf(someone).join(' ').split(' '));
  if ([...a!, ...b!].some((word) => word.length === 1 || /[./]/.test(word))) return false;
  while (a!.length > 0 && b!.length > 0) {
    let [x, y] = [a!.shift()!, b!.shift()!];
    // Until both have come to the end of the same name, the shorter one takes in its next word.
    while (!soundAlike(x, y)) {
      const [soundX, soundY] = [soundKey(x), soundKey(y)];
      if (soundX.length < soundY.length && a!.length > 0) x += ` ${a!.shift()}`;
      else if (soundY.length < soundX.length && b!.length > 0) y += ` ${b!.shift()}`;
      else return false;
    }
  }
  return true;
}

function isReordered(one: ComparedNames, other: ComparedNames): boolean {
  const orders = [
    [0, 2, 1],
    [1, 0, 2],
    [1, 2, 0],
    [2, 0, 1],
    [2, 1, 0],
  ] as const;
  return orders.some((order) =>
    one.parts.every((name, index) => areAlike(name, other.parts[order[index]!]!)),
  );
}

type BirthsCompared = 'birth_date' | 'birth_year' | 'different' | 'unknown';

/** Years are Ethiopian, and may be one apart: people remember them wrong. An estimated age, two. */
function compareBirths(one: Details['birth'], other: Details['birth']): BirthsCompared {
  if (!one || !other) return 'unknown';
  const [a, b] = [one.date, other.date];
  if (a.date === b.date && a.precision === 'day' && b.precision === 'day') return 'birth_date';
  const allowed = a.precision === 'age' || b.precision === 'age' ? 2 : 1;
  return Math.abs(one.year - other.year) <= allowed ? 'birth_year' : 'different';
}

function collect(index: Map<string, Namesakes[]>, key: string, namesakes: Namesakes): void {
  const group = index.get(key);
  if (group) group.push(namesakes);
  else index.set(key, [namesakes]);
}
