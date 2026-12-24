import { HttpStatus, Inject, Injectable } from '@nestjs/common';
import type {
  Compared,
  ImportComparison,
  ImportOrigins,
  ImportRowDecision,
  ImportRowState,
  SameOrOther,
} from '@wbssms/shared/import';
import type { Names } from '@wbssms/shared/people';
import { and, asc, eq, inArray, or } from 'drizzle-orm';
import type { User } from '../../platform/access.ts';
import { ApiError } from '../../platform/api-error.ts';
import { Clock } from '../../platform/clock.ts';
import { Database } from '../../platform/database/database.ts';
import { AuditTrail } from '../audit/index.ts';
import { Duplicates, People, PersonalViews } from '../people/index.ts';
import { Imports } from './imports.ts';
import { aboutPresent, isOwn, type Question, sameQuestions } from './questions.ts';
import { batch, commit, type PersonToImport, possibleDuplicate, row } from './tables.ts';

/** What an officer decides about a row before it is committed, and what they need to see for it. */
@Injectable()
export class RowDecisions {
  constructor(
    @Inject(Database) private readonly database: Database,
    @Inject(Clock) private readonly clock: Clock,
    @Inject(AuditTrail) private readonly audit: AuditTrail,
    @Inject(People) private readonly people: People,
    @Inject(Duplicates) private readonly duplicates: Duplicates,
    @Inject(Imports) private readonly imports: Imports,
    @Inject(PersonalViews) private readonly views: PersonalViews,
  ) {}

  /**
   * Leaves a row out, or says who is whom. It takes the place of what was decided before. A row that
   * was sent back by a commit can be tried again in this way, perhaps with other answers.
   */
  async decide(
    { id: batchId, number }: { id: string; number: number },
    { leaveOut, answers }: ImportRowDecision,
    user: User,
  ): Promise<void> {
    // Comes before the lock on the row, as in a commit, so that nobody waits in a circle.
    await this.duplicates.recording(async () => {
      const { connection } = this.database;
      const [found] = await connection
        .select({ id: row.id, state: row.state, record: row.record })
        .from(row)
        .where(and(eq(row.batchId, batchId), eq(row.number, number)))
        // A commit of this row and a decision about it follow each other.
        .for('no key update');
      if (!found) throw noRow();
      if (found.state === 'committed') {
        throw new ApiError(HttpStatus.CONFLICT, 'import.already_committed', 'It is committed');
      }
      if (!found.record) {
        throw new ApiError(HttpStatus.CONFLICT, 'import.row_wrong', 'The row has errors');
      }
      const questions = await aboutPresent(
        this.people,
        await connection
          .select()
          .from(possibleDuplicate)
          .where(and(eq(possibleDuplicate.rowId, found.id), eq(possibleDuplicate.isSame, false))),
      );
      const answerOf = answersTo(questions, answers);

      const answered = {
        ...{ answeredAt: this.clock.now(), answeredBy: user.id },
        answeredByUsername: user.username,
      };
      const nobody = { answer: null, answeredAt: null, answeredBy: null, answeredByUsername: null };
      const isChanged = questions.filter(({ id, answer }) => answer !== (answerOf.get(id) ?? null));
      for (const { id } of isChanged) {
        const answer = answerOf.get(id);
        await connection
          .update(possibleDuplicate)
          .set(answer ? { ...answered, answer } : nobody)
          .where(eq(possibleDuplicate.id, id));
      }
      await this.#logSame(batchId, number, isChanged, answerOf);
      const isOpen = questions.some(({ id }) => !answerOf.has(id));
      const state: ImportRowState = leaveOut ? 'left_out' : isOpen ? 'duplicate' : 'ready';
      if (state === found.state && isChanged.length === 0) return;
      await connection.update(row).set({ state, problems: [] }).where(eq(row.id, found.id));
      await this.audit.recordChange({
        action: leaveOut ? 'import.row_left_out' : 'import.row_decided',
        recordType: 'import.batch',
        recordId: batchId,
        details: { row: number },
      });
    });
  }

  /**
   * As by hand, whoever is said to be on record already has an entry of their own, and so does taking
   * that back. Who is somebody else is logged by the commit, once both are on record.
   */
  async #logSame(
    batchId: string,
    number: number,
    changed: readonly Question[],
    answerOf: ReadonlyMap<string, SameOrOther>,
  ): Promise<void> {
    const entries = sameQuestions(changed).flatMap(([question]) => {
      const { id, about, personId, answer: before } = question!;
      const isSame = answerOf.get(id) === 'same';
      if (!personId || (!isSame && before !== 'same')) return [];
      const action = `import.same_${about}${isSame ? '' : '_taken_back'}` as const;
      return [
        {
          ...{ action, recordType: 'people.person' as const, recordId: personId, personId },
          details: { import: batchId, row: number },
        },
      ];
    });
    await this.audit.recordChanges(entries);
  }

  /** A row beside everyone whom it resembles. The view is logged, for each person on record too. */
  async compare({
    id: batchId,
    number,
  }: {
    id: string;
    number: number;
  }): Promise<ImportComparison> {
    const shown = await this.imports.row(batchId, number);
    if (!shown) throw noRow();
    const { connection } = this.database;
    const [found] = await connection
      .select({ id: row.id, record: row.record })
      .from(row)
      .where(and(eq(row.batchId, batchId), eq(row.number, number)));
    if (!found?.record) {
      throw new ApiError(HttpStatus.CONFLICT, 'import.row_wrong', 'The row has errors');
    }
    const questions = await aboutPresent(
      this.people,
      await connection
        .select()
        .from(possibleDuplicate)
        .where(eq(possibleDuplicate.rowId, found.id)),
    );
    const onRecord = await this.people.toCompare([
      ...new Set(questions.flatMap(({ personId }) => personId ?? [])),
    ]);
    const otherIds = questions.flatMap(({ otherRowId }) => otherRowId ?? []);
    const others =
      otherIds.length === 0
        ? []
        : await connection
            .select({ id: row.id, record: row.record })
            .from(row)
            .where(inArray(row.id, otherIds));
    // Their guardian is shown, because the one in the row may take the place of that one.
    await this.views.record(onRecord, 'with family');
    await this.audit.recordEvents([
      { action: 'import.row_compared', recordType: 'import.batch', recordId: batchId },
      ...onRecord.map(({ id }) => ({
        ...({
          action: 'import.person_compared',
          recordType: 'people.person',
          recordId: id,
        } as const),
        personId: id,
      })),
    ]);
    return {
      row: shown,
      person: personIn(found.record),
      guardian: guardianIn(found.record),
      others: questions.flatMap(({ id, personId, otherRowId, otherAs }) => {
        if (personId) {
          const known = onRecord.find((each) => each.id === personId);
          return known ? [{ ...known, id }] : [];
        }
        const record = others.find((each) => each.id === otherRowId)?.record;
        const other = record && (otherAs === 'person' ? personIn(record) : guardianIn(record));
        // A row with errors was never understood, so its name is all there is.
        return other ? [{ ...other, id }] : [];
      }),
    };
  }

  /** From which files and rows a person came, the first one first. The id may be an earlier one. */
  async originsOf(id: string): Promise<ImportOrigins> {
    const personId = await this.people.presentId(id);
    const found = await this.database.connection
      .select({ row, commit, fileName: batch.fileName })
      .from(row)
      .innerJoin(commit, eq(commit.id, row.commitId))
      .innerJoin(batch, eq(batch.id, row.batchId))
      .where(or(eq(row.personId, personId), eq(row.guardianId, personId)))
      .orderBy(asc(commit.committedAt), asc(row.number));
    return {
      items: found.map(({ row: { batchId, number, outcome, ...links }, commit: by, fileName }) => ({
        ...{ batchId, fileName, row: number, outcome: outcome! },
        as: links.personId === personId ? ('person' as const) : ('guardian' as const),
        ...{ committedAt: by.committedAt.toISOString(), committedBy: by.committedByUsername },
      })),
    };
  }
}

/** The answer to each question by its id, or a refusal if they make no sense. */
function answersTo(
  questions: readonly Question[],
  answers: ImportRowDecision['answers'],
): Map<string, SameOrOther> {
  const refuse = (code: `import.${string}`, message: string) =>
    new ApiError(HttpStatus.BAD_REQUEST, code, message);
  if (answers.some(({ id }) => !questions.some((question) => question.id === id))) {
    throw refuse(
      'import.no_such_question',
      'An answer is to a question that this row does not have',
    );
  }
  const answerOf = new Map<string, SameOrOther>();
  const same: Question[] = [];
  for (const group of sameQuestions(questions)) {
    const given = answers.filter(({ id }) => group.some((question) => question.id === id));
    const [first] = given;
    if (!first) continue;
    if (given.some(({ answer }) => answer !== first.answer)) {
      throw new ApiError(
        HttpStatus.CONFLICT,
        'import.answers_disagree',
        'Two records were joined, and there are different answers about them',
      );
    }
    for (const { id } of group) answerOf.set(id, first.answer);
    if (first.answer === 'same') same.push(group[0]!);
  }
  if (same.some(isOwn)) {
    throw refuse('import.own_guardian', 'Nobody is their own guardian');
  }
  for (const about of ['person', 'guardian'] as const) {
    const people = same.filter((question) => question.about === about && question.personId);
    if (people.length > 1) {
      throw refuse('import.same_as_two', 'Nobody is the same as two people in the register');
    }
  }
  return answerOf;
}

const noRow = () =>
  new ApiError(HttpStatus.NOT_FOUND, 'import.row_not_found', 'There is no such row');

function personIn({ person, member }: PersonToImport): Compared {
  const { givenName, fatherName, grandfatherName, personal, contact, sectionId, family } = person;
  const relative = family.guardian?.relative;
  return {
    ...{ givenName, fatherName, grandfatherName },
    sectionId: sectionId ?? null,
    ...{ gender: personal.gender, birthDate: personal.birthDate, phones: contact.phones },
    guardian: relative?.kind === 'new' ? namesOf(relative) : null,
    memberNumber: null,
    ...{ category: member?.category ?? null, status: member?.status ?? null },
  };
}

const namesOf = ({ givenName, fatherName, grandfatherName }: Names): Names => ({
  ...{ givenName, fatherName, grandfatherName },
});

function guardianIn({ person }: PersonToImport): Compared | null {
  const relative = person.family.guardian?.relative;
  if (relative?.kind !== 'new') return null;
  return {
    ...{ ...namesOf(relative), phones: relative.phones, guardian: null, gender: null },
    ...{ birthDate: null, sectionId: null, memberNumber: null, category: null, status: null },
  };
}
