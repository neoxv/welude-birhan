import { randomUUID } from 'node:crypto';
import { HttpStatus, Inject, Injectable } from '@nestjs/common';
import type { Access, Permission } from '@wbssms/shared/access';
import type { NewSessions, Session, SessionsQuery } from '@wbssms/shared/attendance';
import {
  dateInAddisAbaba,
  daysAfter,
  type IsoDate,
  momentAt,
  startOfDay,
} from '@wbssms/shared/calendar';
import {
  and,
  asc,
  count,
  eq,
  gte,
  inArray,
  isNotNull,
  isNull,
  lt,
  type SQL,
  sql,
} from 'drizzle-orm';
import type { User } from '../../platform/access.ts';
import { ApiError } from '../../platform/api-error.ts';
import { Clock } from '../../platform/clock.ts';
import { Database } from '../../platform/database/database.ts';
import { violates } from '../../platform/database/violation.ts';
import { AuditTrail, changesBetween } from '../audit/index.ts';
import { People } from '../people/index.ts';
import { Thresholds } from '../settings/index.ts';
import { overIfBegunBefore, requireWindow, windowOf } from './attendance-window.ts';
import { lastDayToChange, monthOf } from './locking.ts';
import { Programs, requireProgram } from './programs.ts';
import { program, record, schoolMonth, session } from './tables.ts';

/** Enough for a year of Sundays. */
const LONGEST_SERIES = 53;

/** A Session with what follows from its closing, which is null until then. */
export interface FoundSession extends Session {
  closing: { closedAt: string; lastDayToCorrect: IsoDate } | null;
  /** As in `SessionDetails`, but with the reason, which is not for everyone. */
  canEnterUntil: IsoDate | null;
  enteredLater: { at: string; by: string; reason: string } | null;
  /**
   * That its day would still allow a correction or a later entry, and only the month does not, which
   * is stored for Auditors.
   */
  isKeptByMonth: boolean;
}

/** The Sessions of the Programs: setting them up, finding, opening and closing them. */
@Injectable()
export class Sessions {
  constructor(
    @Inject(Database) private readonly database: Database,
    @Inject(Clock) private readonly clock: Clock,
    @Inject(AuditTrail) private readonly audit: AuditTrail,
    @Inject(Programs) private readonly programs: Programs,
    @Inject(Thresholds) private readonly thresholds: Thresholds,
    @Inject(People) private readonly people: People,
  ) {}

  /** The Sessions on these days that the user may run, in the order in which they begin. */
  async list({ from, to }: SessionsQuery, access: Access): Promise<Session[]> {
    return this.#select(
      and(
        gte(session.startsAt, startOfDay(from)),
        lt(session.startsAt, startOfDay(daysAfter(to, 1))),
        await this.#runBy(access),
      ),
    );
  }

  /**
   * The Sessions that someone opened and nobody closed, though attendance can no longer be taken:
   * those of any day that the user may run, the oldest first.
   */
  async leftOpen(access: Access): Promise<Session[]> {
    return this.#select(
      and(
        isNotNull(session.openedAt),
        isNull(session.closedAt),
        lt(session.startsAt, overIfBegunBefore(this.clock.now())),
        await this.#runBy(access),
      ),
    );
  }

  /** The Session with this id. Refuses the request if there is none, or the user may not run it. */
  async require(
    id: string,
    access: Access,
    permission: Permission = 'sessions.run',
  ): Promise<FoundSession> {
    const [found] = await this.#select(eq(session.id, id));
    requireProgram(access, permission, found?.program);
    if (!found) throw sessionNotFound();
    return found;
  }

  /**
   * Does something that is allowed only while the Session is open and attendance can be taken. It
   * cannot close before the work is done, and work that comes while it is closing waits and is then
   * refused. Nobody's records are joined meanwhile either.
   */
  async whileOpen<T>(id: string, access: Access, work: (open: Session) => Promise<T>): Promise<T> {
    return this.database.transaction(async () => {
      await this.people.holdOffMerges();
      const found = await this.#locked(id, access, 'sessions.run', 'share');
      if (found.state !== 'open') {
        throw new ApiError(
          HttpStatus.CONFLICT,
          'attendance.session_not_open',
          'The Session is not open',
        );
      }
      requireWindow(found, this.clock.now());
      return work(found);
    });
  }

  /**
   * Does something that is allowed only between the closing of a Session and its locking, for whoever
   * may correct it. Such work is done one after another, and judged when its turn comes.
   */
  async whileCorrectable<T>(
    id: string,
    access: Access,
    work: (closed: FoundSession) => Promise<T>,
  ): Promise<T> {
    return this.database.transaction(async () => {
      await this.people.holdOffMerges();
      const found = await this.#locked(id, access, 'attendance.correct', 'no key update');
      if (!found.closing) {
        throw new ApiError(
          HttpStatus.CONFLICT,
          'attendance.session_not_closed',
          'The Session has not been closed',
        );
      }
      if (found.isKeptByMonth) throw monthStored();
      if (found.state === 'locked') {
        throw refuse(
          'attendance.session_locked',
          `The Session could be corrected until ${found.closing.lastDayToCorrect}`,
        );
      }
      return work(found);
    });
  }

  /**
   * Lets an officer enter the attendance of a past Session from a paper list, whether or not somebody
   * had opened it. That is possible until the day on which it would lock if it were closed now, and
   * never once its month is stored for Auditors. So what is Locked stays as it is, and so does such a
   * month.
   */
  async beginLaterEntry(
    id: string,
    reason: string,
    { user, access }: { user: User; access: Access },
  ): Promise<FoundSession> {
    return this.database.transaction(async () => {
      const found = await this.#locked(id, access, 'attendance.correct', 'no key update');
      if (found.closing) {
        throw refuse('attendance.already_closed', 'The Session has already been closed');
      }
      if (found.attendance.timing !== 'after') {
        throw refuse('attendance.not_over', 'Attendance can still be taken at the door');
      }
      if (found.enteredLater) {
        throw refuse('attendance.entry_begun', 'Somebody has already begun to enter it');
      }
      if (!found.canEnterUntil) throw found.isKeptByMonth ? monthStored() : entryTooLate();
      const now = this.clock.now();
      await this.database.connection
        .update(session)
        .set({
          ...{ openedAt: sql`coalesce(${session.openedAt}, ${now})`, enteredLaterAt: now },
          ...{ enteredLaterBy: user.id, enteredLaterByUsername: user.username },
          enteredLaterReason: reason,
        })
        .where(eq(session.id, id));
      await this.audit.recordChange({
        action: 'attendance.entry_begun',
        recordType: 'attendance.session',
        recordId: id,
        changes: changesBetween(null, { reason }, { sensitive: 'all' }),
      });
      return this.require(id, access, 'attendance.correct');
    });
  }

  /** Like `whileOpen`, for whoever enters the attendance from a paper list. */
  async whileEntering<T>(
    id: string,
    access: Access,
    work: (open: Session) => Promise<T>,
  ): Promise<T> {
    return this.database.transaction(async () => {
      await this.people.holdOffMerges();
      const found = await this.#locked(id, access, 'attendance.correct', 'share');
      if (found.closing) {
        throw refuse('attendance.already_closed', 'The Session has already been closed');
      }
      if (!found.enteredLater) {
        throw refuse('attendance.entry_not_begun', 'Nobody has said yet why it is entered later');
      }
      if (!found.canEnterUntil) throw found.isKeptByMonth ? monthStored() : entryTooLate();
      return work(found);
    });
  }

  /** The Session, which nobody can close or change until the transaction ends. */
  async #locked(
    id: string,
    access: Access,
    permission: Permission,
    strength: 'share' | 'no key update',
  ): Promise<FoundSession> {
    await this.database.connection
      .select({ id: session.id })
      .from(session)
      .where(eq(session.id, id))
      .for(strength);
    return this.require(id, access, permission);
  }

  /** Creates one Session or a weekly series, all of it or nothing. */
  async create(
    { programId, date, time, location, weeklyUntil }: NewSessions,
    access: Access,
  ): Promise<Session[]> {
    await this.programs.requireFor(access, 'sessions.run', programId);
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
      await this.audit.recordChanges(
        created.map(({ id, startsAt }) => ({
          action: 'attendance.session_created',
          recordType: 'attendance.session',
          recordId: id,
          changes: changesBetween(
            null,
            { programId, startsAt: startsAt.toISOString(), location },
            { sensitive: [] },
          ),
        })),
      );
      return this.#select(
        inArray(
          session.id,
          created.map(({ id }) => id),
        ),
      );
    });
  }

  /** Lets check-in begin, if attendance can be taken by now. */
  async open(id: string, access: Access): Promise<FoundSession> {
    requireWindow(await this.require(id, access), this.clock.now());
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

  /**
   * Ends check-in, whether or not attendance could still be taken. Waits for the check-ins that have
   * begun, and holds up whatever comes later until the transaction around it ends.
   */
  async close(id: string, access: Access): Promise<FoundSession> {
    await this.people.holdOffMerges();
    const { startsAt } = await this.require(id, access);
    // Everyone still on the way would be Absent.
    if (this.clock.now() < new Date(startsAt)) {
      throw new ApiError(
        HttpStatus.CONFLICT,
        'attendance.not_begun',
        'A Session cannot be closed before it begins',
      );
    }
    // From here on the setting has no say about this Session.
    const { lockingDays } = await this.thresholds.current();
    const closed = await this.database.connection
      .update(session)
      .set({
        closedAt: this.clock.now(),
        lastDayToCorrect: lastDayToChange(new Date(startsAt), lockingDays),
      })
      .where(and(eq(session.id, id), isNotNull(session.openedAt), isNull(session.closedAt)))
      .returning({ id: session.id });
    if (closed.length === 0) {
      throw new ApiError(
        HttpStatus.CONFLICT,
        'attendance.cannot_close',
        'The Session was not opened, or has already been closed',
      );
    }
    return this.require(id, access);
  }

  /** That the user may run the Session. */
  async #runBy(access: Access): Promise<SQL> {
    const programs = await this.programs.list(access, 'sessions.run');
    return inArray(
      session.programId,
      programs.map(({ id }) => id),
    );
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

  async #select(where: SQL | undefined): Promise<FoundSession[]> {
    const rows = await this.database.connection
      .select({
        ...{ id: session.id, startsAt: session.startsAt, location: session.location },
        ...{ openedAt: session.openedAt, closedAt: session.closedAt },
        lastDayToCorrect: session.lastDayToCorrect,
        enteredLater: {
          at: session.enteredLaterAt,
          by: session.enteredLaterByUsername,
          reason: session.enteredLaterReason,
        },
        program: { id: program.id, name: program.name, sectionIds: program.sectionIds },
      })
      .from(session)
      .innerJoin(program, eq(program.id, session.programId))
      .where(where)
      .orderBy(asc(session.startsAt), asc(program.name));
    const countOf = await this.#counts(rows.map(({ id }) => id));
    const { lockingDays } = await this.thresholds.current();
    const now = this.clock.now();
    const today = dateInAddisAbaba(now);
    const found = rows.map(({ lastDayToCorrect, ...row }) => {
      const attendance = windowOf({ startsAt: row.startsAt.toISOString() }, now);
      // Stored at the closing. Until then, and for a Session closed before it was stored, the
      // setting of today counts.
      const lastDay = lastDayToCorrect ?? lastDayToChange(row.startsAt, lockingDays);
      const isOver = row.closedAt !== null || attendance.timing === 'after';
      const month = monthOf(dateInAddisAbaba(row.startsAt));
      return { ...row, attendance, lastDay, month, isInTime: isOver && today <= lastDay };
    });
    // The Sessions at the door have nothing to do with it, so scans do not ask.
    const stored = await this.#storedMonths(
      found.filter(({ isInTime }) => isInTime).map(({ month }) => month),
    );
    return found.map(
      ({ openedAt, closedAt, startsAt, enteredLater, lastDay, month, isInTime, ...rest }) => {
        const { at, by, reason } = enteredLater;
        const isKeptByMonth = isInTime && stored.has(month);
        const canChange = isInTime && !isKeptByMonth;
        const closing = closedAt && { closedAt: closedAt.toISOString(), lastDayToCorrect: lastDay };
        return {
          ...rest,
          startsAt: startsAt.toISOString(),
          state: closing ? (canChange ? 'closed' : 'locked') : openedAt ? 'open' : 'scheduled',
          present: countOf(rest.id, 'present'),
          late: countOf(rest.id, 'late'),
          closing,
          canEnterUntil: !closing && canChange ? lastDay : null,
          enteredLater: at && { at: at.toISOString(), by: by!, reason: reason! },
          isKeptByMonth,
        };
      },
    );
  }

  /** Which of these months, named by their first days, are stored for Auditors and so never change. */
  async #storedMonths(months: IsoDate[]): Promise<Set<IsoDate>> {
    if (months.length === 0) return new Set();
    const rows = await this.database.connection
      .select({ firstDay: schoolMonth.firstDay })
      .from(schoolMonth)
      .where(inArray(schoolMonth.firstDay, [...new Set(months)]));
    return new Set(rows.map(({ firstDay }) => firstDay));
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

const refuse = (code: `attendance.${string}`, message: string) =>
  new ApiError(HttpStatus.CONFLICT, code, message);

const entryTooLate = () =>
  refuse('attendance.entry_too_late', 'It would be locked by now, so nothing can be entered');

const monthStored = () =>
  refuse(
    'attendance.month_stored',
    'The month of the Session is stored for Auditors, so its attendance does not change any more',
  );

const sessionNotFound = () =>
  new ApiError(HttpStatus.NOT_FOUND, 'attendance.session_not_found', 'There is no such Session');
