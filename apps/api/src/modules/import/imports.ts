import { randomUUID } from 'node:crypto';
import { HttpStatus, Inject, Injectable } from '@nestjs/common';
import { dateInAddisAbaba } from '@wbssms/shared/calendar';
import {
  type ImportBatch,
  type ImportCommit,
  ImportColumn,
  type ImportDuplicate,
  type ImportRow,
  type ImportRows,
  type ImportRowsQuery,
  type OpenedImportBatch,
  MAX_IMPORT_ROWS,
} from '@wbssms/shared/import';
import type { PersonSummary } from '@wbssms/shared/people';
import { and, asc, count, desc, eq, getTableColumns, inArray, type SQL, sql } from 'drizzle-orm';
import type { User } from '../../platform/access.ts';
import { ApiError } from '../../platform/api-error.ts';
import { Clock } from '../../platform/clock.ts';
import { Database } from '../../platform/database/database.ts';
import { AuditTrail } from '../audit/index.ts';
import { People } from '../people/index.ts';
import { datesIn } from './read-row.ts';
import { FileReader } from './file-reader.ts';
import type { PeopleRow } from './people-sheet.ts';
import { aboutPresent, commonAnswer, isOwn, sameQuestions } from './questions.ts';
import { type FoundDuplicate, RowChecks } from './row-checks.ts';
import { batch, commit, possibleDuplicate, row } from './tables.ts';
import { EXAMPLE, headingOf } from './template.ts';

const PAGE_SIZE = 50;
const LATEST = 100;
const ROWS_AT_ONCE = 500;
const DUPLICATES_AT_ONCE = 10_000;
/** What is shown of a name. One that is longer is wrong anyway. */
const MOST_OF_NAME = 60;

/** A file of which one of these columns is missing altogether cannot be meant for this. */
const NEEDED: ImportColumn[][] = [
  ['givenName'],
  ['fatherName'],
  ['grandfatherName'],
  ['gender'],
  ['birthDate', 'estimatedAge'],
];

/** The holding area: files that were uploaded, and what was found in them. */
@Injectable()
export class Imports {
  constructor(
    @Inject(Database) private readonly database: Database,
    @Inject(Clock) private readonly clock: Clock,
    @Inject(AuditTrail) private readonly audit: AuditTrail,
    @Inject(FileReader) private readonly reader: FileReader,
    @Inject(RowChecks) private readonly checks: RowChecks,
    @Inject(People) private readonly people: People,
  ) {}

  /** Checks a file and keeps it with its rows. Nothing enters the register. */
  async check(file: Buffer, fileName: string, user: User): Promise<OpenedImportBatch> {
    const sheet = await this.reader.read(file, {
      headings: Object.fromEntries(
        ImportColumn.options.map((column) => [column, headingOf(column)]),
      ) as Record<ImportColumn, string>,
      needed: NEEDED,
      example: EXAMPLE,
      maxRows: MAX_IMPORT_ROWS,
    });
    const { rows, duplicates } = await this.checks.check(sheet.rows);
    const id = randomUUID();
    await this.database.transaction(async () => {
      const { connection } = this.database;
      await connection.insert(batch).values({
        id,
        fileName: shortened(fileName),
        file,
        uploadedAt: this.clock.now(),
        uploadedBy: user.id,
        uploadedByUsername: user.username,
        exampleRows: sheet.exampleRows,
        absentColumns: sheet.absentColumns,
      });
      for (const some of chunks(rows, ROWS_AT_ONCE)) {
        await connection.insert(row).values(some.map((each) => ({ ...each, batchId: id })));
      }
      for (const some of chunks(duplicates, DUPLICATES_AT_ONCE)) {
        await connection.execute(insertOf(some));
      }
      await this.audit.recordChange({
        action: 'import.file_checked',
        recordType: 'import.batch',
        recordId: id,
        details: { rows: rows.length },
      });
    });
    return this.batch(id);
  }

  /** The latest files. */
  batches(): Promise<ImportBatch[]> {
    return this.#batches();
  }

  async batch(id: string): Promise<OpenedImportBatch> {
    const [found] = await this.#batches(eq(batch.id, id));
    if (!found) throw noBatch();
    const ready = await this.database.connection
      .select({ number: row.number })
      .from(row)
      .where(and(eq(row.batchId, id), eq(row.state, 'ready')))
      .orderBy(asc(row.number));
    return { ...found, readyRows: ready.map(({ number }) => number) };
  }

  /** The original file. The view is logged, for it holds everything about everyone in it. */
  async file(id: string): Promise<Buffer> {
    const [found] = await this.database.connection
      .select({ file: batch.file })
      .from(batch)
      .where(eq(batch.id, id));
    if (!found) throw noBatch();
    await this.#logView('import.file_downloaded', id);
    return found.file;
  }

  /** One page of rows, with what is wrong and whom they resemble. The view is logged. */
  async rows(batchId: string, { state, page }: ImportRowsQuery): Promise<ImportRows> {
    const { uploadedAt } = await this.batch(batchId);
    const chosen = and(eq(row.batchId, batchId), state && eq(row.state, state));
    const [counted] = await this.database.connection
      .select({ total: count() })
      .from(row)
      .where(chosen);
    const items = await this.#rows(chosen, uploadedAt, page);
    await this.#logView('import.rows_viewed', batchId);
    return { items, total: counted!.total, pageSize: PAGE_SIZE };
  }

  /** One row by its number, for a caller who logs the view. Undefined if there is none. */
  async row(batchId: string, number: number): Promise<ImportRow | undefined> {
    const { uploadedAt } = await this.batch(batchId);
    const [found] = await this.#rows(
      and(eq(row.batchId, batchId), eq(row.number, number)),
      uploadedAt,
    );
    return found;
  }

  async #rows(chosen: SQL | undefined, uploadedAt: string, page = 1): Promise<ImportRow[]> {
    const day = dateInAddisAbaba(new Date(uploadedAt));
    const found = await this.database.connection
      .select({
        id: row.id,
        number: row.number,
        cells: row.cells,
        state: row.state,
        problems: row.problems,
        notices: row.notices,
        missing: row.missing,
        personId: row.personId,
        outcome: row.outcome,
        isUnderstood: sql<boolean>`${row.record} IS NOT NULL`,
      })
      .from(row)
      .where(chosen)
      .orderBy(asc(row.number))
      .limit(PAGE_SIZE)
      .offset((page - 1) * PAGE_SIZE);
    const duplicates = await this.#duplicatesOf(found.map(({ id }) => id));
    return found.map(({ cells, personId, outcome, isUnderstood, ...rest }) => ({
      ...rest,
      isSentBack: rest.state === 'error' && isUnderstood,
      missing: rest.state === 'error' ? [] : rest.missing,
      committed: personId && outcome ? { personId, outcome } : null,
      name: nameIn(cells, 'person'),
      duplicates: duplicates.get(rest.id) ?? [],
      dates: datesIn(cells, day),
    }));
  }

  async #batches(which?: SQL): Promise<ImportBatch[]> {
    const { connection } = this.database;
    const found = await connection
      .select({
        id: batch.id,
        fileName: batch.fileName,
        uploadedAt: batch.uploadedAt,
        uploadedBy: batch.uploadedByUsername,
        exampleRows: batch.exampleRows,
        absentColumns: batch.absentColumns,
      })
      .from(batch)
      .where(which)
      .orderBy(desc(batch.uploadedAt), asc(batch.id))
      .limit(LATEST);
    if (found.length === 0) return [];
    const inState = (state: string) =>
      sql<number>`count(*) FILTER (WHERE ${row.state} = ${state})`.mapWith(Number);
    const counted = await connection
      .select({
        batchId: row.batchId,
        rows: count(),
        error: inState('error'),
        duplicate: inState('duplicate'),
        ready: inState('ready'),
        leftOut: inState('left_out'),
        committed: inState('committed'),
      })
      .from(row)
      .where(
        inArray(
          row.batchId,
          found.map(({ id }) => id),
        ),
      )
      .groupBy(row.batchId);
    const commits = await connection
      .select()
      .from(commit)
      .where(
        inArray(
          commit.batchId,
          found.map(({ id }) => id),
        ),
      )
      .orderBy(desc(commit.committedAt), asc(commit.id));
    return found.map(({ uploadedAt, ...rest }) => {
      const { rows, error, duplicate, ready, leftOut, committed } = counted.find(
        ({ batchId }) => batchId === rest.id,
      )!;
      return {
        ...rest,
        uploadedAt: uploadedAt.toISOString(),
        counts: { rows, error, duplicate, ready, leftOut, committed },
        commits: commits.filter(({ batchId }) => batchId === rest.id).map(commitShown),
      };
    });
  }

  async #duplicatesOf(rowIds: string[]): Promise<Map<string, ImportDuplicate[]>> {
    if (rowIds.length === 0) return new Map();
    const { connection } = this.database;
    const found = await aboutPresent(
      this.people,
      await connection
        .select()
        .from(possibleDuplicate)
        .where(inArray(possibleDuplicate.rowId, rowIds)),
    );
    const people = await this.people.byIds(found.flatMap(({ personId }) => personId ?? []));
    const otherRowIds = found.flatMap(({ otherRowId }) => otherRowId ?? []);
    const others = new Map(
      (otherRowIds.length === 0
        ? []
        : await connection
            .select({ id: row.id, number: row.number, cells: row.cells })
            .from(row)
            .where(inArray(row.id, otherRowIds))
      ).map((other) => [other.id, other]),
    );
    const result = new Map<string, ImportDuplicate[]>();
    for (const same of sameQuestions(found)) {
      // What nobody has to answer says less than a question about the same person.
      const question = same.find(({ isSame }) => !isSame) ?? same[0]!;
      const { id, rowId, about, reasons, isSame, personId, otherRowId, otherAs } = question;
      const other = otherRowId && others.get(otherRowId);
      const duplicate: ImportDuplicate = {
        ...{ id, about, reasons, isSame },
        answer: commonAnswer(same.filter((each) => !each.isSame || isSame)),
        canBeSame: !isOwn(question),
        person: (personId && (people.get(personId) as PersonSummary | undefined)) || null,
        row: other
          ? { number: other.number, as: otherAs!, name: nameIn(other.cells, otherAs!) }
          : null,
      };
      result.set(rowId, [...(result.get(rowId) ?? []), duplicate]);
    }
    // Those in the register first, and then in the order of the file.
    for (const duplicates of result.values()) {
      duplicates.sort((a, b) => (a.row?.number ?? 0) - (b.row?.number ?? 0));
    }
    return result;
  }

  async #logView(
    action: 'import.rows_viewed' | 'import.file_downloaded',
    recordId: string,
  ): Promise<void> {
    await this.audit.recordEvent({ action, recordType: 'import.batch', recordId });
  }
}

export const commitShown = (saved: typeof commit.$inferSelect): ImportCommit => {
  const { id, committedAt, committedByUsername, rows, registered, onRecord, guardians } = saved;
  return {
    ...{ id, committedAt: committedAt.toISOString(), committedBy: committedByUsername },
    ...{ rows, registered, onRecord, guardians },
  };
};

const noBatch = () =>
  new ApiError(HttpStatus.NOT_FOUND, 'import.batch_not_found', 'There is no such import');

/** The three names as they were typed, right or wrong. */
function nameIn(cells: PeopleRow['cells'], of: 'person' | 'guardian'): string {
  const columns: ImportColumn[] =
    of === 'person'
      ? ['givenName', 'fatherName', 'grandfatherName']
      : ['guardianGivenName', 'guardianFatherName', 'guardianGrandfatherName'];
  return columns
    .map((column) => cells[column])
    .filter((cell) => typeof cell === 'string')
    .map((name) => (name.length > MOST_OF_NAME ? `${name.slice(0, MOST_OF_NAME)}…` : name))
    .join(' ');
}

/** Only the name of the file, in one line and without the folder that some browsers send. */
const shortened = (fileName: string): string =>
  fileName
    .replace(/^.*[/\\]/, '')
    .replace(/[\p{Control}\p{Surrogate}]/gu, '')
    .trim()
    .slice(0, 200) || 'import.xlsx';

/**
 * There can be twenty for each row. As one JSON value they take a fraction of the time that a hundred
 * thousand times eight parameters do.
 */
function insertOf(duplicates: readonly FoundDuplicate[]): SQL {
  const columns = Object.entries(getTableColumns(possibleDuplicate)) as [
    keyof FoundDuplicate,
    { name: string },
  ][];
  const values = duplicates.map((duplicate) =>
    Object.fromEntries(columns.map(([key, { name }]) => [name, duplicate[key]])),
  );
  return sql`INSERT INTO ${possibleDuplicate}
    SELECT * FROM jsonb_populate_recordset(NULL::${possibleDuplicate}, ${JSON.stringify(values)}::jsonb)`;
}

function* chunks<T>(items: readonly T[], size: number): Generator<T[]> {
  for (let start = 0; start < items.length; start += size) {
    yield items.slice(start, start + size);
  }
}
