import { HttpStatus, Inject, Injectable } from '@nestjs/common';
import type {
  AuditEntry,
  AuditEntrySummary,
  AuditFilters,
  AuditSearch,
} from '@wbssms/shared/audit';
import { startOfDay } from '@wbssms/shared/calendar';
import { and, desc, eq, gte, inArray, lt, type SQL, sql } from 'drizzle-orm';
import type { PgColumn } from 'drizzle-orm/pg-core';
import { z } from 'zod';
import { ApiError } from '../../platform/api-error.ts';
import { Database } from '../../platform/database/database.ts';
import { PAGE_SIZE } from '../../platform/pages.ts';
import { PERSON, RecordNames } from './record-names.ts';
import { entry } from './tables.ts';

const DAY = 86_400_000;

/** Reads the audit trail, for Auditors. */
@Injectable()
export class AuditLog {
  constructor(
    @Inject(Database) private readonly database: Database,
    @Inject(RecordNames) private readonly names: RecordNames,
  ) {}

  async search(search: AuditSearch) {
    const { userId, recordType, recordId, action, from, to, before } = search;
    if (from && to && to < from) {
      throw new ApiError(
        HttpStatus.BAD_REQUEST,
        'audit.ends_before_start',
        'The last day is before the first',
      );
    }
    const personIds = search.person && (await this.#personIds(search.person));

    // One more than a page holds shows whether another follows.
    const rows = await this.database.connection
      .select(summaryColumns)
      .from(entry)
      .where(
        and(
          userId ? eq(entry.actorId, userId) : undefined,
          personIds ? inArray(entry.personId, personIds) : undefined,
          recordType ? eq(entry.recordType, recordType) : undefined,
          recordId ? eq(entry.recordId, recordId) : undefined,
          action ? eq(entry.action, action) : undefined,
          from ? gte(entry.recordedAt, startOfDay(from)) : undefined,
          to ? lt(entry.recordedAt, new Date(startOfDay(to).getTime() + DAY)) : undefined,
          before ? await this.#olderThan(before) : undefined,
        ),
      )
      .orderBy(desc(entry.recordedAt), desc(entry.sequence))
      .limit(PAGE_SIZE + 1);
    const page = rows.slice(0, PAGE_SIZE);
    return {
      items: await this.#describe(page),
      older: rows.length > PAGE_SIZE ? page.at(-1)!.id : null,
    };
  }

  async find(id: string): Promise<AuditEntry> {
    const [found] = await this.database.connection.select().from(entry).where(eq(entry.id, id));
    if (!found) throw entryNotFound();
    const [summary] = await this.#describe([found]);
    const { changes, details } = found;
    const values = [
      ...Object.values(changes).flatMap((change) =>
        'old' in change ? [change.old, change.new] : [],
      ),
      ...Object.values(details),
    ];
    const ids = values.filter((value) => z.uuid().safeParse(value).success) as string[];
    return { ...summary!, changes, details, names: await this.names.namesOf(ids) };
  }

  async filters(): Promise<AuditFilters> {
    const [recordTypes, actions, userIds] = await Promise.all([
      this.#valuesOf(entry.recordType),
      this.#valuesOf(entry.action),
      this.#valuesOf(entry.actorId),
    ]);
    const users = await Promise.all(userIds.map((id) => this.#userWith(id)));
    return {
      users: users.sort((a, b) => a.username.localeCompare(b.username)),
      recordTypes,
      actions,
    };
  }

  /**
   * The different values in a column. Jumps from each to the next through the index, where DISTINCT
   * would read the whole log.
   */
  async #valuesOf(column: PgColumn): Promise<string[]> {
    const { rows } = await this.database.connection.execute<{ value: string }>(sql`
      WITH RECURSIVE found (value) AS (
        (SELECT ${column} FROM ${entry} WHERE ${column} IS NOT NULL ORDER BY ${column} LIMIT 1)
        UNION ALL
        SELECT (
          SELECT ${column} FROM ${entry} WHERE ${column} > found.value ORDER BY ${column} LIMIT 1
        )
        FROM found WHERE found.value IS NOT NULL
      )
      SELECT value FROM found WHERE value IS NOT NULL`);
    return rows.map(({ value }) => value);
  }

  /** With the username of their latest entry. */
  async #userWith(id: string) {
    const [latest] = await this.database.connection
      .select({ username: entry.actorUsername })
      .from(entry)
      .where(eq(entry.actorId, id))
      .orderBy(desc(entry.recordedAt), desc(entry.sequence))
      .limit(1);
    return { id, username: latest!.username! };
  }

  /** Several, if records of the person were joined. */
  async #personIds(person: string): Promise<string[]> {
    const isId = z.uuid().safeParse(person).success;
    const id = isId ? person : await this.names.idOf(PERSON, person);
    if (!id) {
      throw new ApiError(
        HttpStatus.NOT_FOUND,
        'audit.person_not_found',
        'Nobody has this Member Number',
      );
    }
    return this.names.everyIdOf(PERSON, id);
  }

  async #olderThan(id: string): Promise<SQL> {
    const [last] = await this.database.connection
      .select({ recordedAt: entry.recordedAt, sequence: entry.sequence })
      .from(entry)
      .where(eq(entry.id, id));
    if (!last) throw entryNotFound();
    // Compared as a pair, which the index can follow; two conditions with OR would read far more.
    const position = sql`(${sql.param(last.recordedAt, entry.recordedAt)}, ${last.sequence})`;
    return sql`(${entry.recordedAt}, ${entry.sequence}) < ${position}`;
  }

  async #describe(rows: Row[]): Promise<AuditEntrySummary[]> {
    const nameOf = await this.names.find(
      rows.flatMap(({ recordType, recordId, personId }) => [
        ...(recordType && recordId ? [{ type: recordType, id: recordId }] : []),
        ...(personId ? [{ type: PERSON, id: personId }] : []),
      ]),
    );
    return rows.map((row) => ({
      id: row.id,
      recordedAt: row.recordedAt.toISOString(),
      user: row.actorId ? { id: row.actorId, username: row.actorUsername! } : null,
      action: row.action,
      record:
        row.recordType && row.recordId
          ? {
              type: row.recordType,
              id: row.recordId,
              name: nameOf(row.recordType, row.recordId),
            }
          : null,
      person: row.personId
        ? { id: row.personId, memberNumber: nameOf(PERSON, row.personId) }
        : null,
    }));
  }
}

const summaryColumns = {
  id: entry.id,
  recordedAt: entry.recordedAt,
  actorId: entry.actorId,
  actorUsername: entry.actorUsername,
  action: entry.action,
  recordType: entry.recordType,
  recordId: entry.recordId,
  personId: entry.personId,
};
type Row = Pick<typeof entry.$inferSelect, keyof typeof summaryColumns>;

const entryNotFound = () =>
  new ApiError(HttpStatus.NOT_FOUND, 'audit.entry_not_found', 'There is no such entry');
