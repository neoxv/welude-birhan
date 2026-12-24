import { randomUUID } from 'node:crypto';
import { setImmediate } from 'node:timers/promises';
import { Inject, Injectable } from '@nestjs/common';
import { type IsoDate, isMinor } from '@wbssms/shared/calendar';
import { ImportColumn, type ImportProblem, type ImportRowState } from '@wbssms/shared/import';
import type { MissingDetail } from '@wbssms/shared/people';
import { Clock } from '../../platform/clock.ts';
import { checkExistingMember, type ExistingMember } from '../membership/index.ts';
import {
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
export const columnOf: Record<string, ImportColumn> = {
  'personal.birthDate': 'birthDate',
  'contact.phones.0': 'phone',
  'family.guardian': 'guardianGivenName',
  'family.consent.givenOn': 'consentDate',
  sectionId: 'section',
};
export const columnOfMember: Partial<Record<keyof ExistingMember, ImportColumn>> = {
  joinedOn: 'yearJoined',
};

/** Other requests are answered in between, at least this often. */
const MILLISECONDS_AT_ONCE = 15;

/**
 * How many people a row lists as possibly the same. A row that was copied down a whole column
 * resembles thousands, which nobody could read and no memory could hold.
 */
export const MOST_ALIKE = 20;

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

    const checked = [];
    for (const row of rows) {
      const read = readRow(row, offers, today);
      const id = randomUUID();
      const { missing, member } = this.#judge(read, checkNewcomer(read.person), today);
      comparison.addPerson(id, read);
      checked.push({ id, row, read, missing, member });
      await pause();
    }
    // Only now, because parents often have a row of their own, which may come later.
    for (const { id, read } of checked) {
      comparison.addGuardian(id, read);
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
export const inOrder = (problems: readonly ImportProblem[]): ImportProblem[] =>
  problems.toSorted((a, b) => place(a) - place(b));
const place = ({ column }: ImportProblem) =>
  column === null ? -1 : ImportColumn.options.indexOf(column);

/** Lets other work go on whenever some time has passed since it last could. */
export function pauses(): () => Promise<void> {
  let last = performance.now();
  return async () => {
    if (performance.now() - last < MILLISECONDS_AT_ONCE) return;
    await setImmediate();
    last = performance.now();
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

  addGuardian(rowId: string, { person, cells }: ReadRow): void {
    const guardian = person.family.guardian?.relative;
    if (guardian?.kind !== 'new') return;
    if (cells.hasProblem('guardianGivenName', 'guardianFatherName', 'guardianGrandfatherName')) {
      return;
    }
    const { givenName, fatherName, grandfatherName } = guardian;
    const someone = {
      ...{ givenName, fatherName, grandfatherName },
      phones: cells.hasProblem('guardianPhone') ? [] : guardian.phones,
      birthDate: null,
      guardianPhones: [],
    };
    const matches = this.#known.matchesOf(someone);
    const same = matches.filter(({ id }) => this.#isSameGuardian(someone, id, rowId));
    // Those in the register go first, since they are there whatever becomes of the file.
    const chosen = same.find(({ id }) => !this.#inFile.has(id)) ?? same[0];
    if (chosen) {
      this.#note(rowId, 'guardian', chosen, true);
      return;
    }
    this.#ask(rowId, 'guardian', matches);
    this.#remember(someone, rowId, 'guardian');
  }

  /** An adult with the very same names and phone. */
  #isSameGuardian(someone: Someone, id: string, rowId: string): boolean {
    const other = this.#known.get(id)!;
    const isOwnChild = this.#inFile.get(id)?.otherRowId === rowId;
    return (
      !isOwnChild &&
      (['givenName', 'fatherName', 'grandfatherName'] as const).every(
        (name) => someone[name].toLowerCase() === other[name].toLowerCase(),
      ) &&
      someone.phones.some((phone) => other.phones.includes(phone)) &&
      !isMinor(other.birthDate, this.#today)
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
