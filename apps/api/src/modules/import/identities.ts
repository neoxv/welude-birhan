import type { possibleDuplicate, row } from './tables.ts';

/** Someone in a file: the person of a row, or the guardian whom it names. */
export type Party = `${'person' | 'guardian'} ${string}`;
export const party = (as: 'person' | 'guardian', rowId: string): Party => `${as} ${rowId}`;
/** Someone in a file, or the id of someone in the register. */
type Anyone = string;
export const isInFile = (one: Anyone): one is Party => one.includes(' ');

type RowLinks = Pick<typeof row.$inferSelect, 'id' | 'personId' | 'guardianId'>;
type Question = Pick<
  typeof possibleDuplicate.$inferSelect,
  'rowId' | 'about' | 'personId' | 'otherRowId' | 'otherAs' | 'isSame' | 'answer'
>;

/**
 * Who in a file is whom, by what the check found, what officers answered and what was committed. All
 * who are the same person form a group. It needs all rows of the file, because a guardian can be
 * recorded with one row and named in others.
 */
export class Identities {
  readonly #groups: Groups;
  /** Without those who are taken for the same only by their names and a phone. */
  readonly #assured = new Groups();
  /** By group, the people in the register. */
  readonly #onRecord = new Map<Anyone, Set<string>>();
  /** By group, the groups of other people. */
  readonly #others = new Map<Anyone, Set<Anyone>>();

  constructor(rows: readonly RowLinks[], questions: readonly Question[]) {
    const known = new Set<string>();
    const others: [Anyone, Anyone][] = [];
    const assumed: [Anyone, Anyone][] = [];
    for (const { id, personId, guardianId } of rows) {
      for (const [as, link] of [
        ['person', personId],
        ['guardian', guardianId],
      ] as const) {
        if (!link) continue;
        this.#assured.join(party(as, id), link);
        known.add(link);
      }
    }
    for (const { rowId, about, personId, otherRowId, otherAs, isSame, answer } of questions) {
      const pair: [Anyone, Anyone] = [
        party(about, rowId),
        personId ?? party(otherAs!, otherRowId!),
      ];
      if (personId) known.add(personId);
      if (answer === 'same') this.#assured.join(...pair);
      if (answer === 'other') others.push(pair);
      if (isSame) assumed.push(pair);
    }

    this.#groups = this.#assured.copy();
    for (const personId of known) collect(this.#onRecord, this.groupOf(personId), personId);
    for (const [one, other] of others) {
      collect(this.#others, this.groupOf(one), this.groupOf(other));
      collect(this.#others, this.groupOf(other), this.groupOf(one));
    }
    for (const pair of assumed) this.#assume(...pair);
  }

  /** The same for everyone who is the same person. */
  groupOf(one: Anyone): Anyone {
    return this.#groups.of(one);
  }

  /** Who somebody is in the register, as far as this file tells. */
  onRecord(one: Anyone): string | undefined {
    const [personId] = this.#onRecord.get(this.groupOf(one)) ?? [];
    return personId;
  }

  /** Whether an officer said that they are this person, and not only their names and a phone. */
  isAssured(one: Anyone, personId: string): boolean {
    return this.#assured.of(one) === this.#assured.of(personId);
  }

  /** Whether an officer found that these two are not the same person. */
  areOthers(one: Anyone, other: Anyone): boolean {
    return this.#others.get(this.groupOf(one))?.has(this.groupOf(other)) ?? false;
  }

  /** Whether somebody would be two people in the register, or the same as someone they are not. */
  isContradicted(one: Anyone): boolean {
    return (this.#onRecord.get(this.groupOf(one))?.size ?? 0) > 1 || this.areOthers(one, one);
  }

  /** What an officer said counts for more than what the names suggest. */
  #assume(one: Anyone, other: Anyone): void {
    const [from, to] = [this.groupOf(one), this.groupOf(other)];
    const people = new Set([
      ...(this.#onRecord.get(from) ?? []),
      ...(this.#onRecord.get(to) ?? []),
    ]);
    if (from === to || this.areOthers(from, to) || people.size > 1) return;
    this.#groups.join(from, to);
    if (people.size > 0) this.#onRecord.set(to, people);
    for (const group of this.#others.get(from) ?? []) {
      this.#others.get(group)!.delete(from);
      collect(this.#others, group, to);
      collect(this.#others, to, group);
    }
    this.#others.delete(from);
  }
}

/** Joins things into groups, each of which is known by one of its members. */
class Groups {
  readonly #next: Map<string, string>;

  constructor(next: Iterable<[string, string]> = []) {
    this.#next = new Map(next);
  }

  copy(): Groups {
    return new Groups(this.#next);
  }

  of(one: string): string {
    let last = one;
    for (let next = this.#next.get(last); next; next = this.#next.get(last)) last = next;
    // The next search is short.
    for (let each = one; each !== last;) {
      const next = this.#next.get(each)!;
      this.#next.set(each, last);
      each = next;
    }
    return last;
  }

  /** The group of the other takes in that of the one. */
  join(one: string, other: string): void {
    const [group, otherGroup] = [this.of(one), this.of(other)];
    if (group !== otherGroup) this.#next.set(group, otherGroup);
  }
}

function collect<K, V>(sets: Map<K, Set<V>>, key: K, value: V): void {
  const set = sets.get(key);
  if (set) set.add(value);
  else sets.set(key, new Set([value]));
}
