import { randomUUID } from 'node:crypto';
import type { IsoDate, RecordedDate } from '@wbssms/shared/calendar';
import type { ImportNotice, ImportProblem } from '@wbssms/shared/import';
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
import {
  disagreements,
  familyIn,
  type FamilyInRows,
  familyNotTaken,
  relativeIn,
  tellsMore,
} from './one-person.ts';
import { type Match, MOST_ALIKE, type Papers, together } from './papers.ts';
import type { PersonToImport } from './tables.ts';

export interface RowToCommit {
  id: string;
  number: number;
  record: PersonToImport;
}

/** The rules of the register, as they are today. Each gives the problems by the columns of the file. */
export interface Rules {
  /** Whether this is the record of the user who commits, or was said to be. */
  isOwn: (personId: string) => boolean;
  newcomer: (
    person: NewPerson,
    guardian: GuardianToBe | null,
    onRecord: PersonOnRecord | undefined,
  ) => { checked: CheckedNewcomer; problems: ImportProblem[] };
  member: (
    member: ExistingMember,
    person: { sectionId: string | null; birthDate: RecordedDate | null },
  ) => { member: ExistingMember; problems: ImportProblem[] };
  /**
   * For a Learner on record, whose standing is not only up to the paper any more. `member` is one to
   * whom there was no objection.
   */
  learner: (member: ExistingMember, birthDate: RecordedDate) => ImportProblem[];
}

/** Someone whom a row resembles, about whom nobody has decided. */
export interface OpenQuestion {
  about: 'person' | 'guardian';
  other: string | Party;
  reasons: Match['reasons'];
}

export interface CommitPlan {
  /** `guardianRow` is the row that names the guardian: that of the newcomer, or another of theirs. */
  newcomers: (NewcomerToRecord & { row: RowToCommit; guardianRow: RowToCommit })[];
  relatives: { id: string; relative: NewRelative; row: RowToCommit }[];
  members: (MemberToRecord & { row: RowToCommit })[];
  others: [string, string][];
  /** Rows that enter the register, or whose person was there. */
  settled: {
    row: RowToCommit;
    personId: string;
    guardianId: string | null;
    outcome: 'registered' | 'on_record';
    /** What became of the row that the officer would not expect, such as a guardian left out. */
    notices: ImportNotice[];
  }[];
  /** Rows that no longer fit. */
  wrong: { row: RowToCommit; problems: ImportProblem[] }[];
  open: { row: RowToCommit; questions: OpenQuestion[] }[];
  /** Rows of someone who is in another row, which was sent back. */
  following: RowToCommit[];
}

interface Newcomer {
  /** The one that is registered. */
  row: RowToCommit;
  /** All of this person. */
  rows: readonly RowToCommit[];
  inRows: FamilyInRows;
  id: string;
  someone: Someone;
  onRecord: PersonOnRecord | undefined;
  others: string[];
}

/** What is known of somebody who is compared with others. */
interface Comparing {
  onRecord?: PersonOnRecord | undefined;
  /** They seem to be the same, but nobody said so. */
  doubtful?: string | undefined;
  /** Whether someone in the file enters the register. */
  isThere: (other: Party) => boolean;
}

/** The guardian of a newcomer: someone who will be there, or who has to be recorded with them. */
interface Guardian extends GuardianToBe {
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
  /** By group, rows that entered before, from which a Membership was recorded. */
  #earlier: ReadonlyMap<string, RowToCommit[]> = new Map();
  /** Rows of people who are registered already. */
  readonly #recognised: {
    row: RowToCommit;
    onRecord: PersonOnRecord;
    earlier: readonly RowToCommit[];
  }[] = [];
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

  async plan(
    rows: readonly RowToCommit[],
    earlier: readonly RowToCommit[] = [],
  ): Promise<CommitPlan> {
    this.#earlier = Map.groupBy(earlier, ({ id }) => this.#identities.groupOf(party('person', id)));
    // Of two rows with the same person, one is registered: the one that says how they are a Member.
    const isMember = ({ record: { member } }: RowToCommit) => Number(member !== null);
    const people = Map.groupBy(
      rows.toSorted((a, b) => isMember(b) - isMember(a) || a.number - b.number),
      ({ id }) => this.#identities.groupOf(party('person', id)),
    );
    for (const [group, ofPerson] of people) {
      this.#place(group, ofPerson);
      await this.#pause();
    }
    const inOrder = [...this.#newcomers].sort(([, a], [, b]) => a.row.number - b.row.number);
    this.#newcomers.clear();
    for (const [group, newcomer] of inOrder) this.#newcomers.set(group, newcomer);

    while (!(await this.#judgeAll()));
    this.#settleOthers();
    return this.#plan;
  }

  /** Finds out who the person of these rows is, and whether anyone alike is undecided. */
  #place(group: string, rows: readonly RowToCommit[]): void {
    const [row] = rows as [RowToCommit, ...RowToCommit[]];
    const self = party('person', row.id);
    const personId = this.#identities.onRecord(self);
    const problem = this.#identities.isContradicted(self)
      ? 'import.answers_disagree'
      : personId && this.#rules.isOwn(personId)
        ? 'import.own_record'
        : undefined;
    if (problem) {
      const problems = [{ column: null, code: problem }];
      this.#plan.wrong.push(...rows.map((each) => ({ row: each, problems })));
      return;
    }
    const found = personId ? this.#onRecord.get(personId) : undefined;
    // The standing of a Member stays as it is on record, so their rows are not compared with each
    // other, but each with those that entered before.
    const isMember = found?.person.memberNumber != null;
    const differing = disagreements(isMember ? [] : rows);
    if (differing.size > 0) {
      this.#sendBack(rows, differing);
      return;
    }
    if (found?.isRegistered && this.#identities.isAssured(self, found.row.id)) {
      const earlier = this.#earlier.get(group) ?? [];
      for (const each of rows) {
        const problems = isMember && disagreements([each, ...earlier]).get(each);
        if (problems) this.#plan.wrong.push({ row: each, problems });
        else this.#recognised.push({ row: each, onRecord: found, earlier });
      }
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
      this.#sendBackOpen(row, rows, 'person', open);
      return;
    }
    const id = onRecord?.row.id ?? randomUUID();
    const inRows = familyIn(rows, this.#identities);
    this.#newcomers.set(group, { row, rows, inRows, id, someone, onRecord, others });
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
   */
  #compare(
    self: Party,
    someone: Someone,
    options: Comparing & { /** Their old paper ID. */ paper?: string | undefined },
  ): { open: Match[]; others: string[] } {
    const holders = this.#papers.holdersOf(options.paper);
    // Most rows resemble a few people at most. Those that were decided about are among them, so ask
    // for more until there are enough undecided ones, or no others.
    for (let most = 2 * MOST_ALIKE; ; most *= 4) {
      const alike = this.#known.matchesOf(someone, undefined, most);
      const { open, others } = this.#undecided(self, together(alike, holders), options);
      if (open.length >= MOST_ALIKE || alike.length < most) return { open, others };
    }
  }

  /** Of those whom somebody resembles, see `#compare`. */
  #undecided(
    self: Party,
    alike: readonly Match[],
    { onRecord, doubtful, isThere }: Comparing,
  ): { open: Match[]; others: string[] } {
    const group = this.#identities.groupOf(self);
    const open: Match[] = [];
    const others: string[] = [];
    for (const match of alike) {
      const { id } = match;
      if (id !== doubtful && this.#identities.groupOf(id) === group) continue;
      if (isInFile(id) && !isThere(id)) continue;
      if (onRecord?.others.has(id)) continue;
      if (this.#identities.areOthers(self, id)) others.push(id);
      else open.push(match);
    }
    return { open, others };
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
      const { row, rows, id, onRecord, inRows } = newcomer;
      const { guardianRow, family } = inRows;
      const { member } = row.record;
      const person = { ...row.record.person, family };
      const guardian = this.#guardianOf(guardianRow, guardians);
      const { checked, problems } = this.#rules.newcomer(person, guardian, onRecord);
      if (this.#identities.isContradicted(party('guardian', guardianRow.id))) {
        problems.push(atGuardian('import.answers_disagree'));
      } else if (guardian) {
        const tie = [id, guardian.id].sort().join(' ');
        if (guardian.id === id) problems.push(atGuardian('family.own_relative'));
        else if (ties.has(tie) || onRecord?.relatives.get(guardian.id) === 'dependant') {
          problems.push(atGuardian('family.already_tied'));
        } else if (onRecord?.relatives.get(guardian.id) === 'other') {
          problems.push(atGuardian('import.guardian_is_relative'));
        }
        ties.add(tie);
      }
      const joining = member && this.#rules.member(member, checked);
      problems.push(...(joining?.problems ?? []));
      const asked =
        problems.length === 0 && guardian
          ? this.#askAbout(guardianRow, guardian, guardians)
          : undefined;
      if (problems.length > 0 || asked?.open.length) {
        if (problems.length > 0) this.#sendBack(rows, this.#byRow(newcomer, problems));
        else this.#sendBackOpen(guardianRow, rows, 'guardian', asked!.open);
        this.#newcomers.delete(group);
        // Someone may have been judged with this person as their guardian.
        isDone = false;
        continue;
      }

      const guardianId = guardian?.id ?? null;
      newcomers.push({ row, id, newcomer: person, onRecord, checked, guardianId, guardianRow });
      const areOthers = (one: string, those: readonly string[]) => {
        for (const other of those) {
          const otherId = this.#idOf(other, guardians);
          if (otherId) others.push([one, otherId]);
        }
      };
      areOthers(id, newcomer.others);
      if (guardian?.isNew && asked!.isFirst) {
        relatives.push({ id: guardian.id, relative: relativeIn(guardianRow)!, row: guardianRow });
        areOthers(guardian.id, asked!.others);
      }
      if (joining) {
        const { birthDate, sectionId } = checked;
        members.push({
          ...{ personId: id, member: joining.member, birthDate, sectionId, row },
          wasLearner: false,
        });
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
      const diedOn = deathIn(newcomer.row) ?? newcomer.onRecord?.diedOn;
      return { ...newcomer.someone, id: newcomer.id, isNew: false, known, diedOn };
    }
    const personId = this.#identities.onRecord(self);
    const found = personId && this.#onRecord.get(personId);
    if (found) {
      const { person, phones, diedOn } = found;
      const { id, birthDate } = person;
      return { id, phones, birthDate, diedOn, isNew: false, known: id };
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
    const { newcomers, members, settled, wrong } = this.#plan;
    const guardianIds = new Map(newcomers.map(({ id, guardianId }) => [id, guardianId]));
    for (const { row, rows, id: personId, inRows, onRecord } of this.#newcomers.values()) {
      const guardianId = guardianIds.get(personId)!;
      const isReplaced = [...(onRecord?.relatives ?? [])].some(
        ([id, relation]) => guardianId && relation === 'primary_guardian' && id !== guardianId,
      );
      for (const each of rows) {
        const isNaming = inRows.naming.has(each);
        settled.push({
          ...{ row: each, personId },
          guardianId: isNaming ? guardianId : null,
          outcome: each === row ? 'registered' : 'on_record',
          notices: [
            ...inRows.notTaken.get(each)!,
            ...membershipNotTaken(each, [row]),
            ...(isNaming && isReplaced ? ['guardian_replaced' as const] : []),
          ],
        });
      }
    }
    const joined = new Map<string, RowToCommit>();
    for (const { row, onRecord, earlier } of this.#recognised) {
      const { id: personId, memberNumber, birthDate, sectionId } = onRecord.person;
      const { member } = row.record;
      // Nothing about them changes, except that a Learner can become the Member they are on paper.
      if (member && !memberNumber && !joined.has(personId)) {
        const checked = this.#rules.member(member, { birthDate, sectionId });
        const problems = onRecord.person.isFormerLearner
          ? [{ column: null, code: 'membership.learner_has_left' }]
          : checked.problems.length > 0
            ? checked.problems
            : this.#rules.learner(checked.member, birthDate!);
        if (problems.length > 0) {
          wrong.push({ row, problems });
          continue;
        }
        // Their paper was compared when the file was checked, but others got papers since.
        const holders = this.#papers.holdersOf(member.oldPaperId ?? undefined);
        const isThere = (other: Party) => this.#newcomerIn(other) !== undefined;
        const { open } = this.#undecided(party('person', row.id), holders, { onRecord, isThere });
        if (open.length > 0) {
          this.#sendBackOpen(row, [row], 'person', open);
          continue;
        }
        joined.set(personId, row);
        members.push({
          ...{ personId, member: checked.member, birthDate: birthDate!, sectionId, row },
          wasLearner: true,
        });
      }
      const from = joined.get(personId);
      settled.push({
        ...{ row, personId, guardianId: null, outcome: 'on_record' },
        notices: [
          ...familyNotTaken(row, onRecord, this.#identities),
          ...membershipNotTaken(row, from ? [from] : earlier),
        ],
      });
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

  /** Of the rows of one person, those with problems. The others wait for them. */
  #sendBack(
    rows: readonly RowToCommit[],
    problemsOf: ReadonlyMap<RowToCommit, ImportProblem[]>,
  ): void {
    for (const row of rows) {
      const problems = problemsOf.get(row);
      if (problems) this.#plan.wrong.push({ row, problems });
      else this.#plan.following.push(row);
    }
  }

  /** Which row of a newcomer each problem is in. The guardian may come from another one. */
  #byRow({ row, inRows }: Newcomer, problems: ImportProblem[]): Map<RowToCommit, ImportProblem[]> {
    return Map.groupBy(problems, ({ column }) =>
      column?.startsWith('guardian')
        ? inRows.guardianRow
        : column?.startsWith('consent')
          ? inRows.consentRow
          : row,
    );
  }

  /** One of the rows of a person has open questions. */
  #sendBackOpen(
    row: RowToCommit,
    rows: readonly RowToCommit[],
    about: 'person' | 'guardian',
    open: readonly Match[],
  ): void {
    const questions = open.slice(0, MOST_ALIKE).map(({ id, reasons }) => ({
      ...{ about, other: id, reasons },
    }));
    this.#plan.open.push({ row, questions });
    this.#plan.following.push(...rows.filter((each) => each !== row));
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
    const guardian = {
      ...{ id: randomUUID(), isNew: true, phones, birthDate: null, known: named },
      diedOn: undefined,
    };
    this.#byGroup.set(group, guardian);
    this.#byRow.set(named, guardian);
    return guardian;
  }

  recordedWith(named: Party): Guardian | undefined {
    return this.#byRow.get(named);
  }
}

/** Unless one of these rows, from which the Membership was recorded, says all that this one does. */
const membershipNotTaken = (
  { record: { member } }: RowToCommit,
  recorded: readonly RowToCommit[],
): ImportNotice[] =>
  !member || recorded.some(({ record }) => record.member && !tellsMore(member, record.member))
    ? []
    : ['membership_not_taken'];

/** The day on which the person of a row died, if it says so. */
const deathIn = ({ record: { member } }: RowToCommit): IsoDate | undefined =>
  member?.status === 'terminated' && member.terminationReason?.code === 'death'
    ? member.statusSince?.date
    : undefined;
const atGuardian = (code: string): ImportProblem => ({ column: 'guardianGivenName', code });
