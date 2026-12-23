import { randomUUID } from 'node:crypto';
import { HttpStatus, Inject, Injectable } from '@nestjs/common';
import type { Access } from '@wbssms/shared/access';
import type { NewSessions, Program, Session, SessionsQuery } from '@wbssms/shared/attendance';
import { daysAfter, type IsoDate, momentAt, startOfDay } from '@wbssms/shared/calendar';
import { and, asc, count, eq, gte, inArray, isNull, lt, type SQL } from 'drizzle-orm';
import { NoAccess } from '../../platform/access.ts';
import { ApiError } from '../../platform/api-error.ts';
import { Clock } from '../../platform/clock.ts';
import { Database } from '../../platform/database/database.ts';
import { violates } from '../../platform/database/violation.ts';
import { AuditTrail, changesBetween } from '../audit/index.ts';
import { coversProgram, Programs } from './programs.ts';
import { program, record, session } from './tables.ts';

/** Enough for a year of Sundays. */
const LONGEST_SERIES = 53;

/** The Sessions of the Programs: setting them up, finding and opening them. */
@Injectable()
export class Sessions {
  constructor(
    @Inject(Database) private readonly database: Database,
    @Inject(Clock) private readonly clock: Clock,
    @Inject(AuditTrail) private readonly audit: AuditTrail,
    @Inject(Programs) private readonly programs: Programs,
  ) {}

  /** The Sessions on these days that the user may run, in the order in which they begin. */
  async list({ from, to }: SessionsQuery, access: Access): Promise<Session[]> {
    const programs = await this.programs.list(access, 'sessions.run');
    return this.#select(
      and(
        gte(session.startsAt, startOfDay(from)),
        lt(session.startsAt, startOfDay(daysAfter(to, 1))),
        inArray(
          session.programId,
          programs.map(({ id }) => id),
        ),
      ),
    );
  }

  /** The Session with this id. Refuses the request if there is none, or the user may not run it. */
  async require(id: string, access: Access): Promise<Session> {
    const [found] = await this.#select(eq(session.id, id));
    if (!found) throw sessionNotFound();
    requireRunning(access, found.program);
    return found;
  }

  /**
   * Does something that is allowed only while the Session is open. It cannot close before the work
   * is done, and work that comes while it is closing waits and is then refused.
   */
  async whileOpen<T>(id: string, access: Access, work: (open: Session) => Promise<T>): Promise<T> {
    return this.database.transaction(async () => {
      await this.database.connection
        .select({ id: session.id })
        .from(session)
        .where(eq(session.id, id))
        .for('share');
      const found = await this.require(id, access);
      if (found.state !== 'open') {
        throw new ApiError(
          HttpStatus.CONFLICT,
          'attendance.session_not_open',
          'The Session is not open',
        );
      }
      return work(found);
    });
  }

  /** Creates one Session or a weekly series, all of it or nothing. */
  async create(
    { programId, date, time, location, weeklyUntil }: NewSessions,
    access: Access,
  ): Promise<Session[]> {
    const found = await this.programs.require(programId);
    requireRunning(access, found);
    if (date < this.clock.today()) {
      throw new ApiError(
        HttpStatus.BAD_REQUEST,
        'attendance.session_in_past',
        'A Session cannot be set up on a day that has passed',
      );
    }
    const created = datesOf(date, weeklyUntil).map((day) => ({
      id: randomUUID(),
      programId,
      startsAt: momentAt(day, time),
      location,
    }));
    return this.database.transaction(async () => {
      await this.#insert(created);
      for (const { id, startsAt } of created) {
        await this.audit.recordChange({
          action: 'attendance.session_created',
          recordType: 'attendance.session',
          recordId: id,
          changes: changesBetween(
            null,
            { programId, startsAt: startsAt.toISOString(), location },
            { sensitive: [] },
          ),
        });
      }
      return this.#select(
        inArray(
          session.id,
          created.map(({ id }) => id),
        ),
      );
    });
  }

  /** Lets check-in begin. */
  async open(id: string, access: Access): Promise<Session> {
    await this.require(id, access);
    return this.database.transaction(async () => {
      const opened = await this.database.connection
        .update(session)
        .set({ openedAt: this.clock.now() })
        .where(and(eq(session.id, id), isNull(session.openedAt)))
        .returning({ id: session.id });
      if (opened.length === 0) {
        throw new ApiError(
          HttpStatus.CONFLICT,
          'attendance.session_not_scheduled',
          'The Session has already been opened',
        );
      }
      await this.audit.recordChange({
        action: 'attendance.session_opened',
        recordType: 'attendance.session',
        recordId: id,
      });
      return this.require(id, access);
    });
  }

  async #insert(created: (typeof session.$inferInsert)[]): Promise<void> {
    try {
      await this.database.connection.insert(session).values(created);
    } catch (error) {
      if (!violates(error, 'session_time_unique')) throw error;
      throw new ApiError(
        HttpStatus.CONFLICT,
        'attendance.session_exists',
        'The Program already has a Session at one of these times',
      );
    }
  }

  async #select(where: SQL | undefined): Promise<Session[]> {
    const rows = await this.database.connection
      .select({
        ...{ id: session.id, startsAt: session.startsAt, location: session.location },
        ...{ openedAt: session.openedAt, closedAt: session.closedAt },
        program: { id: program.id, name: program.name, sectionIds: program.sectionIds },
      })
      .from(session)
      .innerJoin(program, eq(program.id, session.programId))
      .where(where)
      .orderBy(asc(session.startsAt), asc(program.name));
    const countOf = await this.#counts(rows.map(({ id }) => id));
    return rows.map(({ openedAt, closedAt, startsAt, ...rest }) => ({
      ...rest,
      startsAt: startsAt.toISOString(),
      state: closedAt ? 'closed' : openedAt ? 'open' : 'scheduled',
      present: countOf(rest.id, 'present'),
      late: countOf(rest.id, 'late'),
    }));
  }

  async #counts(sessionIds: string[]) {
    const rows = await this.database.connection
      .select({ sessionId: record.sessionId, status: record.status, people: count() })
      .from(record)
      .where(inArray(record.sessionId, sessionIds))
      .groupBy(record.sessionId, record.status);
    return (sessionId: string, status: 'present' | 'late') =>
      rows.find((row) => row.sessionId === sessionId && row.status === status)?.people ?? 0;
  }
}

function requireRunning(access: Access, of: Program): void {
  if (!coversProgram(access, 'sessions.run', of)) throw new NoAccess(['sessions.run']);
}

function datesOf(first: IsoDate, weeklyUntil: IsoDate = first): IsoDate[] {
  if (weeklyUntil < first) {
    throw new ApiError(
      HttpStatus.BAD_REQUEST,
      'attendance.series_ends_before_start',
      'The last day is before the first',
    );
  }
  const dates: IsoDate[] = [];
  for (let date = first; date <= weeklyUntil; date = daysAfter(date, 7)) {
    if (dates.length === LONGEST_SERIES) {
      throw new ApiError(
        HttpStatus.BAD_REQUEST,
        'attendance.series_too_long',
        `A series has at most ${LONGEST_SERIES} Sessions`,
      );
    }
    dates.push(date);
  }
  return dates;
}

const sessionNotFound = () =>
  new ApiError(HttpStatus.NOT_FOUND, 'attendance.session_not_found', 'There is no such Session');
