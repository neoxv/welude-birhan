import { randomUUID } from 'node:crypto';
import { setImmediate } from 'node:timers/promises';
import { Inject, Injectable } from '@nestjs/common';
import type { IsoDate } from '@wbssms/shared/calendar';
import { ImportColumn, type ImportProblem, type ImportRowState } from '@wbssms/shared/import';
import type { MissingDetail, Names } from '@wbssms/shared/people';
import { Clock } from '../../platform/clock.ts';
import { checkExistingMember, type ExistingMember } from '../membership/index.ts';
import {
  type CheckedNewcomer,
  couldBeParent,
  Duplicates,
  type KnownPeople,
  type Match,
  NewcomerChecks,
  type Someone,
} from '../people/index.ts';
import { Lists, Sections } from '../settings/index.ts';
import { type Offers, offersOf } from './offers.ts';
import type { PeopleRow } from './people-sheet.ts';
import { type ReadRow, readRow } from './read-row.ts';
import type { possibleDuplicate, row as rowTable } from './tables.ts';

export type CheckedRow = Omit<typeof rowTable.$inferInsert, 'batchId'>;
export type FoundDuplicate = typeof possibleDuplicate.$inferInsert;

/** Where a problem that the register found is in the file. The register names what a request has. */
const columnOf: Record<string, ImportColumn> = {
  'personal.birthDate': 'birthDate',
  'contact.phones.0': 'phone',
  'family.guardian': 'guardianGivenName',
  'family.consent.givenOn': 'consentDate',
  sectionId: 'section',
};
const columnOfMember: Partial<Record<keyof ExistingMember, ImportColumn>> = {
  joinedOn: 'yearJoined',
};

/** Other requests are answered in between, at least this often. */
const MILLISECONDS_AT_ONCE = 15;

/**
 * How many people a row lists as possibly the same. A row that was copied down a whole column
 * resembles thousands, which nobody could read and no memory could hold.
 */
const MOST_ALIKE = 20;

/** Checks each row by the rules of the register, and compares it with everyone there and in the file. */
@Injectable()
export class RowChecks {
  constructor(
    @Inject(Clock) private readonly clock: Clock,
    @Inject(Lists) private readonly lists: Lists,
    @Inject(Sections) private readonly sections: Sections,
    @Inject(NewcomerChecks) private readonly newcomers: NewcomerChecks,
    @Inject(Duplicates) private readonly duplicates: Duplicates,
  ) {}

  /** What the columns offer today. */
  async offers(): Promise<Offers> {
    return offersOf(await this.lists.all(), await this.sections.on(this.clock.today()));
  }

  async check(
    rows: readonly PeopleRow[],
  ): Promise<{ rows: CheckedRow[]; duplicates: FoundDuplicate[] }> {
    const today = this.clock.today();
    const offers = await this.offers();
    const checkNewcomer = await this.newcomers.prepare();
    // Outside a transaction, so that people can be registered meanwhile. A commit asks again.
    const comparison = new Comparison(await this.duplicates.known(), today);
    const pause = pauses();

    const checked: (Pick<CheckedNewcomer, 'missing'> & {
      id: string;
      row: PeopleRow;
      read: ReadRow;
      member: ExistingMember | undefined;
    })[] = [];
    for (const row of rows) {
      const read = readRow(row, offers, today);
      const id = randomUUID();
      const { missing, member } = this.#judge(read, checkNewcomer(read.person), today);
      comparison.addPerson(id, read);
      checked.push({ id, row, read, missing, member });
      await pause();
    }
    for (const { cells } of guardiansOfEachOther(checked.map(({ read }) => read))) {
      cells.refuse('guardianGivenName', 'guardians_of_each_other');
    }
    // Only now, because parents often have a row of their own, which may come later. Rows without
    // errors go first, so that brothers and sisters do not depend on one that has to be corrected.
    const [wrong, right] = [true, false].map((isWrong) =>
      checked.filter(({ read }) => read.cells.problems.length > 0 === isWrong),
    ) as [typeof checked, typeof checked];
    const withErrors = new Set(wrong.map(({ id }) => id));
    for (const { id, read } of [...right, ...wrong]) {
      comparison.addGuardian(id, read, withErrors);
      await pause();
    }

    return {
      rows: checked.map(({ id, row, read, missing, member }) => {
        const { problems } = read.cells;
        const isWrong = problems.length > 0;
        const state: ImportRowState = isWrong
          ? 'error'
          : comparison.hasQuestion(id)
            ? 'duplicate'
            : 'ready';
        return {
          id,
          number: row.number,
          cells: row.cells,
          state,
          record: isWrong ? null : { person: read.person, member: member ?? null },
          problems: inOrder(problems),
          notices: [
            ...(member && isUnverified(member) ? (['not_verified'] as const) : []),
            ...(row.isHidden ? (['hidden_row'] as const) : []),
            ...(comparison.hasMore(id) ? (['more_duplicates'] as const) : []),
          ],
          missing: isWrong ? [] : missing,
        };
      }),
      duplicates: comparison.found,
    };
  }

  /** Adds what the register objects to, unless the same cell has a problem already. */
  #judge(
    { cells, person, birthDate, member }: ReadRow,
    newcomer: ReturnType<Awaited<ReturnType<NewcomerChecks['prepare']>>>,
    today: IsoDate,
  ): { missing: MissingDetail[]; member: ExistingMember | undefined } {
    const add = (column: ImportColumn | null, code: string) => {
      if (!column || !cells.hasProblem(column)) cells.problems.push({ column, code });
    };
    for (const { path, code } of newcomer.objections) {
      const column = columnOf[path] ?? null;
      add(column === 'birthDate' && cells.has('estimatedAge') ? 'estimatedAge' : column, code);
    }
    if (birthDate) person.personal.birthDate = newcomer.birthDate;
    if (!member) return { missing: newcomer.missing, member };
    const checked = checkExistingMember(
      member,
      { sectionId: newcomer.sectionId, birthDate: birthDate ? newcomer.birthDate : null },
      today,
    );
    for (const { field, code } of checked.objections) {
      add(columnOfMember[field] ?? (field as ImportColumn), code);
    }
    return { missing: newcomer.missing, member: checked.member };
  }
}

/** Someone who came from another school needs no completion. */
const isUnverified = ({ category, completionVerified, formerSchool }: ExistingMember) =>
  !completionVerified &&
  (category === 'candidate'
    ? !formerSchool
    : category === 'regular' || category === 'special_regular');

/** By the columns of the template, from left to right. */
const inOrder = (problems: readonly ImportProblem[]): ImportProblem[] =>
  problems.toSorted((a, b) => place(a) - place(b));
const place = ({ column }: ImportProblem) =>
  column === null ? -1 : ImportColumn.options.indexOf(column);

/** Lets other work go on whenever some time has passed since it last could. */
function pauses(): () => Promise<void> {
  let last = performance.now();
  return async () => {
    if (performance.now() - last < MILLISECONDS_AT_ONCE) return;
    await setImmediate();
    last = performance.now();
  };
}

/**
 * The rows of people who name each other as the guardian. The register allows one tie between two
 * people, so one of the two is wrong.
 */
function guardiansOfEachOther(rows: readonly ReadRow[]): ReadRow[] {
  const keysOf = ({ givenName, fatherName, grandfatherName }: Names, phones: readonly string[]) =>
    phones.map((phone) => [givenName, fatherName, grandfatherName, phone].join('|').toLowerCase());
  const pairs = rows.flatMap((row) => {
    const { names, person, cells } = row;
    const guardian = guardianIn(row);
    if (!names || !guardian || cells.hasProblem('phone', 'otherPhone')) return [];
    const [guardianKey] = keysOf(guardian, guardian.phones);
    return keysOf(names, person.contact.phones)
      .filter((key) => guardianKey && key !== guardianKey)
      .map((key) => ({ row, tie: `${key} ${guardianKey}`, reverse: `${guardianKey} ${key}` }));
  });
  const ties = new Set(pairs.map(({ tie }) => tie));
  return [...new Set(pairs.filter(({ reverse }) => ties.has(reverse)).map(({ row }) => row))];
}

/** The guardian whom a row names, as someone to compare. Undefined without right names. */
function guardianIn({ person, cells }: ReadRow): Someone | undefined {
  const guardian = person.family.guardian?.relative;
  if (guardian?.kind !== 'new') return undefined;
  if (cells.hasProblem('guardianGivenName', 'guardianFatherName', 'guardianGrandfatherName')) {
    return undefined;
  }
  const { givenName, fatherName, grandfatherName } = guardian;
  return {
    ...{ givenName, fatherName, grandfatherName },
    phones: cells.hasProblem('guardianPhone') ? [] : guardian.phones,
    birthDate: null,
    guardianPhones: [],
  };
}

/** Compares the people and guardians of the rows with the register and with each other. */
class Comparison {
  readonly found: FoundDuplicate[] = [];
  readonly #known: KnownPeople;
  readonly #today: IsoDate;
  /** Those from the file, by the id under which they are known. */
  readonly #inFile = new Map<string, { otherRowId: string; otherAs: 'person' | 'guardian' }>();
  readonly #questions = new Set<string>();
  readonly #withMore = new Set<string>();

  constructor(known: KnownPeople, today: IsoDate) {
    this.#known = known;
    this.#today = today;
  }

  hasQuestion(rowId: string): boolean {
    return this.#questions.has(rowId);
  }

  /** Whether they resemble more people than are listed. */
  hasMore(rowId: string): boolean {
    return this.#withMore.has(rowId);
  }

  addPerson(rowId: string, { names, birthDate, person, cells }: ReadRow): void {
    if (!names) return;
    const guardian = person.family.guardian?.relative;
    const someone: Someone = {
      ...names,
      birthDate: birthDate ? person.personal.birthDate : null,
      phones: cells.hasProblem('phone', 'otherPhone') ? [] : person.contact.phones,
      guardianPhones:
        guardian?.kind === 'new' && !cells.hasProblem('guardianPhone') ? guardian.phones : [],
    };
    this.#ask(rowId, 'person', this.#known.matchesOf(someone));
    this.#remember(someone, rowId, 'person');
  }

  /** Someone alone in matching, and right in everything, is the guardian. Otherwise it is a question. */
  addGuardian(rowId: string, row: ReadRow, withErrors: ReadonlySet<string>): void {
    const guardian = guardianIn(row);
    if (!guardian) return;
    const matches = this.#known.matchesOf(guardian);
    const [match] = matches;
    if (match && matches.length === 1 && this.#isGuardian(guardian, match.id, row, withErrors)) {
      // The row of the child itself is no other row, so this is never their own child.
      if (this.#inFile.get(match.id)?.otherRowId !== rowId) {
        this.#note(rowId, 'guardian', match, true);
        return;
      }
    }
    this.#ask(rowId, 'guardian', matches);
    this.#remember(guardian, rowId, 'guardian');
  }

  #isGuardian(
    guardian: Someone,
    id: string,
    { birthDate }: ReadRow,
    withErrors: ReadonlySet<string>,
  ): boolean {
    const other = this.#known.get(id)!;
    const inFile = this.#inFile.get(id);
    return (
      !(inFile && withErrors.has(inFile.otherRowId)) &&
      (['givenName', 'fatherName', 'grandfatherName'] as const).every(
        (name) => guardian[name].toLowerCase() === other[name].toLowerCase(),
      ) &&
      guardian.phones.some((phone) => other.phones.includes(phone)) &&
      couldBeParent(other.birthDate, birthDate ?? null, this.#today)
    );
  }

  /** Those in the register go first, since they are there whatever becomes of the file. */
  #ask(rowId: string, about: 'person' | 'guardian', matches: Match[]) {
    const listed = [
      ...matches.filter(({ id }) => !this.#inFile.has(id)),
      ...matches.filter(({ id }) => this.#inFile.has(id)),
    ].slice(0, MOST_ALIKE);
    for (const match of listed) this.#note(rowId, about, match, false);
    if (matches.length > listed.length) this.#withMore.add(rowId);
  }

  #note(rowId: string, about: 'person' | 'guardian', { id, reasons }: Match, isSame: boolean) {
    const other = this.#inFile.get(id) ?? { personId: id };
    this.found.push({ id: randomUUID(), rowId, about, ...other, reasons, isSame });
    if (!isSame) this.#questions.add(rowId);
  }

  #remember(someone: Someone, otherRowId: string, otherAs: 'person' | 'guardian') {
    const id = randomUUID();
    this.#known.add(id, someone);
    this.#inFile.set(id, { otherRowId, otherAs });
  }
}
