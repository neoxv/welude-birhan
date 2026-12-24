import { randomUUID } from 'node:crypto';
import type { RecordedDate } from '@wbssms/shared/calendar';
import type { ImportProblem } from '@wbssms/shared/import';
import type { NewPerson } from '@wbssms/shared/people';
import type { ExistingMember, MemberToRecord } from '../membership/index.ts';
import type {
  CheckedNewcomer,
  GuardianToBe,
  KnownPeople,
  NewcomerToRecord,
  NewRelative,
  PersonOnRecord,
  Someone,
} from '../people/index.ts';
import { type Identities, isInFile, type Party, party } from './identities.ts';
import { type Match, MOST_ALIKE, type Papers, together } from './papers.ts';
import type { PersonToImport } from './tables.ts';

export interface RowToCommit {
  id: string;
  number: number;
  record: PersonToImport;
}

/** The rules of the register, as they are today. Each gives the problems by the columns of the file. */
export interface Rules {
  newcomer: (
    person: NewPerson,
    guardian: GuardianToBe | null,
    onRecord: PersonOnRecord | undefined,
  ) => { checked: CheckedNewcomer; problems: ImportProblem[] };
  member: (
    member: ExistingMember,
    person: { sectionId: string | null; birthDate: RecordedDate | null },
  ) => { member: ExistingMember; problems: ImportProblem[] };
  /** For a Learner on record, whose standing is not only up to the paper any more. */
  learner: (member: ExistingMember) => ImportProblem[];
}

/** Someone whom a row resembles, about whom nobody has decided. */
export interface OpenQuestion {
  about: 'person' | 'guardian';
  other: string | Party;
  reasons: Match['reasons'];
}

export interface CommitPlan {
  newcomers: (NewcomerToRecord & { row: RowToCommit })[];
  relatives: { id: string; relative: NewRelative; row: RowToCommit }[];
  members: MemberToRecord[];
  others: [string, string][];
  /** Rows that enter the register, or whose person was there. */
  settled: {
    row: RowToCommit;
    personId: string;
    guardianId: string | null;
    outcome: 'registered' | 'on_record';
  }[];
  /** Rows that no longer fit. */
  wrong: { row: RowToCommit; problems: ImportProblem[] }[];
  open: { row: RowToCommit; questions: OpenQuestion[] }[];
  /** Rows of someone who is in another row, which was sent back. */
  following: RowToCommit[];
}

interface Newcomer {
  row: RowToCommit;
  id: string;
  someone: Someone;
  onRecord: PersonOnRecord | undefined;
  others: string[];
}

/** The guardian of a newcomer: someone who will be there, or who has to be recorded with them. */
interface Guardian extends GuardianToBe {
  id: string;
  isNew: boolean;
  /** How `Identities` knows them. */
  known: string;
}

/**
 * Decides which of the chosen rows enter the register, and as whom. Nothing is saved here. Rows are
 * judged by the register of this moment and by each other: whoever is sent back is missing for the
 * others, such as a father who is the guardian in another row, so those are judged again.
 */
export class CommitPlanner {
  readonly #identities: Identities;
  readonly #onRecord: ReadonlyMap<string, PersonOnRecord>;
  readonly #known: KnownPeople;
  readonly #papers: Papers;
  readonly #rules: Rules;
  /** Lets other requests be answered in between. */
  readonly #pause: () => Promise<void>;
  /** Those who are still to be registered, by the group of all who are this person. */
  readonly #newcomers = new Map<string, Newcomer>();
  /** Rows of people who are registered already. */
  readonly #recognised: { row: RowToCommit; onRecord: PersonOnRecord }[] = [];
  /** Rows of someone who is in another row of this commit. */
  readonly #twins: RowToCommit[] = [];
  readonly #plan: CommitPlan = {
    ...{ newcomers: [], relatives: [], members: [], others: [] },
    ...{ settled: [], wrong: [], open: [], following: [] },
  };

  constructor(
    identities: Identities,
    onRecord: ReadonlyMap<string, PersonOnRecord>,
    known: KnownPeople,
    papers: Papers,
    rules: Rules,
    pause: () => Promise<void>,
  ) {
    this.#identities = identities;
    this.#onRecord = onRecord;
    this.#known = known;
    this.#papers = papers;
    this.#rules = rules;
    this.#pause = pause;
  }

  async plan(rows: readonly RowToCommit[]): Promise<CommitPlan> {
    // Of two rows with the same person, one is registered: the one that says how they are a Member.
    const isMember = ({ record: { member } }: RowToCommit) => Number(member !== null);
    for (const row of rows.toSorted((a, b) => isMember(b) - isMember(a) || a.number - b.number)) {
      this.#place(row);
      await this.#pause();
    }
    const inOrder = [...this.#newcomers].sort(([, a], [, b]) => a.row.number - b.row.number);
    this.#newcomers.clear();
    for (const [group, newcomer] of inOrder) this.#newcomers.set(group, newcomer);

    while (!(await this.#judgeAll()));
    this.#settleOthers();
    return this.#plan;
  }

  /** Finds out who the person of a row is, and whether anyone alike is undecided. */
  #place(row: RowToCommit): void {
    const self = party('person', row.id);
    if (this.#identities.isContradicted(self)) {
      this.#plan.wrong.push({ row, problems: [{ column: null, code: 'import.answers_disagree' }] });
      return;
    }
    const personId = this.#identities.onRecord(self);
    const found = personId ? this.#onRecord.get(personId) : undefined;
    if (found?.isRegistered && this.#identities.isAssured(self, found.row.id)) {
      this.#recognised.push({ row, onRecord: found });
      return;
    }
    const group = this.#identities.groupOf(self);
    if (this.#newcomers.has(group)) {
      this.#twins.push(row);
      return;
    }

    const onRecord = found?.isRegistered ? undefined : found;
    const someone = this.#someoneIn(row, onRecord);
    const paper = row.record.member?.oldPaperId ?? undefined;
    const { open, others } = this.#compare(self, someone, {
      ...{ onRecord, paper },
      // A guardian who was registered since is asked about, like anyone else who is alike.
      doubtful: found?.isRegistered ? found.row.id : undefined,
      isThere: (other) => this.#newcomerIn(other) !== undefined,
    });
    if (open.length > 0) {
      this.#sendBackOpen(row, 'person', open);
      return;
    }
    const id = onRecord?.row.id ?? randomUUID();
    this.#newcomers.set(group, { row, id, someone, onRecord, others });
    const known = onRecord?.row.id ?? self;
    this.#known.add(known, someone);
    if (paper) this.#papers.add(paper, known, 'old_paper_id');
  }

  /** Everything that duplicates are found by. What is on record already counts for more. */
  #someoneIn({ id, record: { person } }: RowToCommit, onRecord?: PersonOnRecord): Someone {
    const { givenName, fatherName, grandfatherName } = onRecord?.person ?? person;
    const relative = person.family.guardian?.relative;
    const guardianId = relative && this.#identities.onRecord(party('guardian', id));
    return {
      ...{ givenName, fatherName, grandfatherName },
      birthDate: onRecord?.person.birthDate ?? person.personal.birthDate,
      phones: [...(onRecord?.phones ?? []), ...person.contact.phones],
      guardianPhones: [
        ...(relative?.kind === 'new' ? relative.phones : []),
        ...((guardianId && this.#onRecord.get(guardianId)?.phones) || []),
      ],
    };
  }

  /**
   * Whom somebody resembles: those about whom nobody decided, and those who are somebody else.
   * `isThere` says of someone in the file whether they enter the register.
   */
  #compare(
    self: Party,
    someone: Someone,
    options: {
      onRecord?: PersonOnRecord | undefined;
      /** Their old paper ID. */
      paper?: string | undefined;
      /** They seem to be the same, but nobody said so. */
      doubtful?: string | undefined;
      isThere: (other: Party) => boolean;
    },
  ): { open: Match[]; others: string[] } {
    const { onRecord, paper, doubtful, isThere } = options;
    const holders = this.#papers.holdersOf(paper);
    const group = this.#identities.groupOf(self);
    // Most rows resemble a few people at most. Those that were decided about are among them, so ask
    // for more until there are enough undecided ones, or no others.
    for (let most = 2 * MOST_ALIKE; ; most *= 4) {
      const open: Match[] = [];
      const others: string[] = [];
      const alike = this.#known.matchesOf(someone, undefined, most);
      for (const match of together(alike, holders)) {
        const { id } = match;
        if (id !== doubtful && this.#identities.groupOf(id) === group) continue;
        if (isInFile(id) && !isThere(id)) continue;
        if (onRecord?.others.has(id)) continue;
        if (this.#identities.areOthers(self, id)) others.push(id);
        else open.push(match);
      }
      if (open.length >= MOST_ALIKE || alike.length < most) return { open, others };
    }
  }

  /** Judges all who are left by the rules. Says whether nobody had to be sent back. */
  async #judgeAll(): Promise<boolean> {
    const { newcomers, relatives, members, others } = this.#plan;
    for (const list of [newcomers, relatives, members, others]) list.length = 0;
    const guardians = new NewGuardians();
    const ties = new Set<string>();
    let isDone = true;
    for (const [group, newcomer] of this.#newcomers) {
      await this.#pause();
      const { row, id, onRecord } = newcomer;
      const { person, member } = row.record;
      const guardian = this.#guardianOf(row, guardians);
      const { checked, problems } = this.#rules.newcomer(person, guardian, onRecord);
      if (this.#identities.isContradicted(party('guardian', row.id))) {
        problems.push(atGuardian('import.answers_disagree'));
      } else if (guardian) {
        const tie = [id, guardian.id].sort().join(' ');
        if (guardian.id === id) problems.push(atGuardian('family.own_relative'));
        else if (ties.has(tie) || onRecord?.relatives.has(guardian.id)) {
          problems.push(atGuardian('family.already_tied'));
        }
        ties.add(tie);
      }
      const joining = member && this.#rules.member(member, checked);
      problems.push(...(joining?.problems ?? []));
      const asked =
        problems.length === 0 && guardian ? this.#askAbout(row, guardian, guardians) : undefined;
      if (problems.length > 0 || asked?.open.length) {
        if (problems.length > 0) this.#plan.wrong.push({ row, problems });
        else this.#sendBackOpen(row, 'guardian', asked!.open);
        this.#newcomers.delete(group);
        // Someone may have been judged with this person as their guardian.
        isDone = false;
        continue;
      }

      const guardianId = guardian?.id ?? null;
      newcomers.push({ row, id, newcomer: person, onRecord, checked, guardianId });
      const areOthers = (one: string, those: readonly string[]) => {
        for (const other of those) {
          const otherId = this.#idOf(other, guardians);
          if (otherId) others.push([one, otherId]);
        }
      };
      areOthers(id, newcomer.others);
      if (guardian?.isNew && asked!.isFirst) {
        relatives.push({ id: guardian.id, relative: relativeIn(row)!, row });
        areOthers(guardian.id, asked!.others);
      }
      if (joining) {
        const { birthDate, sectionId } = checked;
        members.push({ personId: id, member: joining.member, birthDate, sectionId });
      }
    }
    return isDone;
  }

  #guardianOf(row: RowToCommit, guardians: NewGuardians): Guardian | null {
    const relative = relativeIn(row);
    if (!relative) return null;
    const self = party('guardian', row.id);
    const group = this.#identities.groupOf(self);
    // They may be registered in this commit as well, with a birth date that was not known.
    const newcomer = this.#newcomers.get(group);
    if (newcomer) {
      const known = party('person', newcomer.row.id);
      return { ...newcomer.someone, id: newcomer.id, isNew: false, known };
    }
    const personId = this.#identities.onRecord(self);
    const found = personId && this.#onRecord.get(personId);
    if (found) {
      const { person, phones } = found;
      return { id: person.id, phones, birthDate: person.birthDate, isNew: false, known: person.id };
    }
    return guardians.for(group, self, relative.phones);
  }

  /**
   * Whom the guardian of a row resembles, if they are new or taken for someone only by their names
   * and phone. Another person who is alike may have been registered since.
   */
  #askAbout(row: RowToCommit, guardian: Guardian, guardians: NewGuardians) {
    const self = party('guardian', row.id);
    const { givenName, fatherName, grandfatherName, phones } = relativeIn(row)!;
    const someone = {
      ...{ givenName, fatherName, grandfatherName, phones },
      ...{ birthDate: null, guardianPhones: [] },
    };
    const isFirst = guardians.recordedWith(self) !== undefined;
    // Whoever is named by another row as well has been compared there.
    const isClear = guardian.isNew ? !isFirst : this.#identities.isAssured(self, guardian.known);
    if (isClear) return { open: [], others: [], isFirst };
    if (isFirst && !this.#known.get(self)) this.#known.add(self, someone);
    const isThere = (other: Party) => this.#idOf(other, guardians) !== undefined;
    return { ...this.#compare(self, someone, { isThere }), isFirst };
  }

  /** Those who were in the register, and rows of someone who is in another row. */
  #settleOthers(): void {
    const { newcomers, members, settled, wrong, following } = this.#plan;
    for (const { row, id, guardianId } of newcomers) {
      settled.push({ row, personId: id, guardianId, outcome: 'registered' });
    }
    const joined = new Set<string>();
    for (const { row, onRecord } of this.#recognised) {
      const { id: personId, memberNumber, birthDate, sectionId } = onRecord.person;
      const { member } = row.record;
      // Nothing about them changes, except that a Learner can become the Member they are on paper.
      if (member && !memberNumber && !joined.has(personId)) {
        const checked = this.#rules.member(member, { birthDate, sectionId });
        const problems = [...checked.problems, ...this.#rules.learner(member)];
        if (problems.length > 0) {
          wrong.push({ row, problems });
          continue;
        }
        joined.add(personId);
        members.push({ personId, member: checked.member, birthDate: birthDate!, sectionId });
      }
      settled.push({ row, personId, guardianId: null, outcome: 'on_record' });
    }
    for (const row of this.#twins) {
      const newcomer = this.#newcomers.get(this.#identities.groupOf(party('person', row.id)));
      if (newcomer) {
        settled.push({ row, personId: newcomer.id, guardianId: null, outcome: 'on_record' });
      } else following.push(row);
    }
  }

  /** The newcomer with this row. Undefined for a guardian, and for a row that does not enter. */
  #newcomerIn(other: Party): Newcomer | undefined {
    const newcomer = this.#newcomers.get(this.#identities.groupOf(other));
    return newcomer && other === party('person', newcomer.row.id) ? newcomer : undefined;
  }

  /** The id in the register, now or after the commit. */
  #idOf(other: string, guardians: NewGuardians): string | undefined {
    if (!isInFile(other)) return other;
    return (this.#newcomerIn(other) ?? guardians.recordedWith(other))?.id;
  }

  #sendBackOpen(row: RowToCommit, about: 'person' | 'guardian', open: readonly Match[]): void {
    const questions = open.slice(0, MOST_ALIKE).map(({ id, reasons }) => ({
      ...{ about, other: id, reasons },
    }));
    this.#plan.open.push({ row, questions });
  }
}

/** Guardians to record with the newcomers. Several rows can name the same one. */
class NewGuardians {
  /** By the group of all who are this person. */
  readonly #byGroup = new Map<string, Guardian>();
  /** By the first row that names them, which says how they are called. */
  readonly #byRow = new Map<Party, Guardian>();

  for(group: string, named: Party, phones: string[]): Guardian {
    const known = this.#byGroup.get(group);
    if (known) return known;
    const guardian = { id: randomUUID(), isNew: true, phones, birthDate: null, known: named };
    this.#byGroup.set(group, guardian);
    this.#byRow.set(named, guardian);
    return guardian;
  }

  recordedWith(named: Party): Guardian | undefined {
    return this.#byRow.get(named);
  }
}

const relativeIn = ({ record }: RowToCommit): NewRelative | undefined => {
  const relative = record.person.family.guardian?.relative;
  return relative?.kind === 'new' ? relative : undefined;
};
const atGuardian = (code: string): ImportProblem => ({ column: 'guardianGivenName', code });
