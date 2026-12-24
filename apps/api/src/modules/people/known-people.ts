import { type RecordedDate, toEthiopian } from '@wbssms/shared/calendar';
import type { DuplicateReason } from '@wbssms/shared/duplicates';
import type { Names } from '@wbssms/shared/people';
import { beginningsOf, soundAlike, soundKey } from './sounds.ts';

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

/** Someone with what is compared again and again. */
interface Compared extends Someone {
  /** The consonants of the three names, one after the other. */
  key: string;
  /** The same for each name, sorted. */
  anyOrder: string;
}
interface Known extends Compared {
  id: string;
}

/** Why these two may be the same person. Empty if they are not alike. */
export const reasonsBetween = (one: Someone, other: Someone): DuplicateReason[] =>
  reasonsFor(prepared(one), prepared(other)) ?? [];

/**
 * Finds people who may be the same. It holds everyone in memory, so that thousands of rows can be
 * compared with the register and with each other in a second or two.
 */
export class KnownPeople {
  readonly #people = new Map<string, Known>();
  readonly #byBeginning = new Map<string, Known[]>();
  readonly #byAnyOrder = new Map<string, Known[]>();

  /**
   * Adds someone, so that whoever comes next is compared with them too. If they are there already,
   * this takes the place of what was known about them.
   */
  add(id: string, someone: Someone): void {
    const before = this.#people.get(id);
    if (before) {
      for (const beginning of beginningsOf(before.givenName)) {
        remove(this.#byBeginning, beginning, before);
      }
      remove(this.#byAnyOrder, before.anyOrder, before);
    }
    const known = { ...prepared(someone), id };
    this.#people.set(id, known);
    for (const beginning of beginningsOf(someone.givenName)) {
      collect(this.#byBeginning, beginning, known);
    }
    collect(this.#byAnyOrder, known.anyOrder, known);
  }

  get(id: string): Someone | undefined {
    return this.#people.get(id);
  }

  /**
   * Whom someone new may be, the most alike first. Of those in `asRelatives` only the names and their
   * own phones are compared, for a user who may know no more about them.
   */
  matchesOf(someone: Someone, asRelatives: ReadonlySet<string> = new Set()): Match[] {
    const newcomer = prepared(someone);
    const matches: Match[] = [];
    for (const known of this.#candidates(newcomer)) {
      const reasons = reasonsFor(
        newcomer,
        asRelatives.has(known.id) ? { ...known, birthDate: null, guardianPhones: [] } : known,
      );
      if (reasons) matches.push({ id: known.id, reasons });
    }
    return matches.sort((a, b) => b.reasons.length - a.reasons.length);
  }

  /** Everyone whose names are alike, whatever else is known. */
  namesakesOf(someone: Someone): string[] {
    const newcomer = prepared(someone);
    return [...this.#candidates(newcomer)]
      .filter((known) => compareNames(newcomer, known))
      .map(({ id }) => id);
  }

  #candidates(newcomer: Compared): Set<Known> {
    const candidates = [
      ...beginningsOf(newcomer.givenName).map((beginning) => this.#byBeginning.get(beginning)),
      this.#byAnyOrder.get(newcomer.anyOrder),
    ];
    return new Set(candidates.flatMap((group) => group ?? []));
  }

  /** Every two of them who may be the same person. */
  *pairs(): Generator<{ ids: [string, string]; reasons: DuplicateReason[] }> {
    for (const known of this.#people.values()) {
      for (const { id, reasons } of this.matchesOf(known)) {
        if (known.id < id) yield { ids: [known.id, id], reasons };
      }
    }
  }
}

/**
 * The rule. A name alone is not enough, for many people share one, and neither is a phone, which a
 * whole family may share. So brothers and sisters, whose given names differ, never match.
 */
function reasonsFor(one: Compared, other: Compared): DuplicateReason[] | undefined {
  const names = compareNames(one, other);
  if (!names) return undefined;
  const birth = compareBirths(one.birthDate, other.birthDate);
  const phones = [...other.phones, ...other.guardianPhones];
  const samePhone = [...one.phones, ...one.guardianPhones].some((phone) => phones.includes(phone));
  const sameBirth = birth === 'birth_date' || birth === 'birth_year';

  const isProbable = {
    // With a phone in common, the birth date was more likely mistaken than the person.
    same_names: birth !== 'different' || samePhone,
    // A child can have the names of its father and grandfather in another order.
    reordered_names: sameBirth,
    given_and_father_names: birth === 'birth_date' || (samePhone && birth !== 'different'),
  }[names];
  if (!isProbable) return undefined;
  return [names, ...(sameBirth ? [birth] : []), ...(samePhone ? (['phone'] as const) : [])];
}

function compareNames(
  one: Compared,
  other: Compared,
): 'same_names' | 'reordered_names' | 'given_and_father_names' | undefined {
  if (soundAlike(one.givenName, other.givenName) && soundAlike(one.fatherName, other.fatherName)) {
    return soundAlike(one.grandfatherName, other.grandfatherName)
      ? 'same_names'
      : 'given_and_father_names';
  }
  if (isDividedDifferently(one, other)) return 'same_names';
  return one.anyOrder === other.anyOrder && isReordered(one, other) ? 'reordered_names' : undefined;
}

const namesOf = ({ givenName, fatherName, grandfatherName }: Names) => [
  givenName,
  fatherName,
  grandfatherName,
];

function prepared(someone: Someone): Compared {
  const keys = namesOf(someone).map(soundKey);
  return {
    ...someone,
    key: keys.join('').replaceAll("'", ''),
    anyOrder: keys.sort().join(' '),
  };
}

/**
 * Whether the names follow each other in the same way, but a name of two words was taken for two
 * names: Haile, Mariam, Bekele and Haile Mariam, Bekele, Tesfaye.
 */
function isDividedDifferently(one: Compared, other: Compared): boolean {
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

function isReordered(one: Names, other: Names): boolean {
  const [a, b] = [namesOf(one), namesOf(other)];
  const orders = [
    [0, 2, 1],
    [1, 0, 2],
    [1, 2, 0],
    [2, 0, 1],
    [2, 1, 0],
  ];
  return orders.some((order) => a.every((name, index) => soundAlike(name, b[order[index]!]!)));
}

/** Years are Ethiopian, and may be one apart: people remember them wrong. An estimated age, two. */
function compareBirths(
  one: RecordedDate | null,
  other: RecordedDate | null,
): 'birth_date' | 'birth_year' | 'different' | 'unknown' {
  if (!one || !other) return 'unknown';
  if (one.date === other.date && one.precision === 'day' && other.precision === 'day') {
    return 'birth_date';
  }
  const apart = Math.abs(toEthiopian(one.date).year - toEthiopian(other.date).year);
  const allowed = one.precision === 'age' || other.precision === 'age' ? 2 : 1;
  return apart <= allowed ? 'birth_year' : 'different';
}

function remove(index: Map<string, Known[]>, key: string, known: Known): void {
  const group = index.get(key) ?? [];
  if (group.includes(known)) group.splice(group.indexOf(known), 1);
}

function collect(index: Map<string, Known[]>, key: string, known: Known): void {
  const group = index.get(key);
  if (group) group.push(known);
  else index.set(key, [known]);
}
