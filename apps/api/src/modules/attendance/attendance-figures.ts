import { HttpStatus, Inject, Injectable } from '@nestjs/common';
import type { Access } from '@wbssms/shared/access';
import type { AttendanceStatus, Program } from '@wbssms/shared/attendance';
import type { Attendance, Drift } from '@wbssms/shared/attendance-reports';
import { dateInAddisAbaba, daysAfter, type IsoDate, startOfDay } from '@wbssms/shared/calendar';
import type { AnyPgColumn } from 'drizzle-orm/pg-core';
import { and, asc, count, desc, eq, gte, inArray, isNotNull, lt, type SQL, sql } from 'drizzle-orm';
import { ApiError } from '../../platform/api-error.ts';
import { Clock } from '../../platform/clock.ts';
import { Database } from '../../platform/database/database.ts';
import { PAGE_SIZE } from '../../platform/pages.ts';
import { People } from '../people/index.ts';
import { program, record, session } from './tables.ts';

/** Which closed Sessions to count, and whom at them. */
export interface AttendanceAsked {
  /** Days at the school. A Session is on the day on which it begins, also if it goes on all night. */
  from: IsoDate;
  to: IsoDate;
  programId?: string | undefined;
  /** The Section that people belonged to when the Session closed. */
  sectionId?: string | undefined;
}

export interface PersonFigures extends Attendance, Drift {
  personId: string;
  /** The day of the last Session that counts here, whether they came or not. */
  lastOn: IsoDate;
}

export interface SessionFigures {
  id: string;
  program: Program;
  startsAt: string;
  /** Nobody, one or several Sections, with null for whoever had none. */
  bySection: (Attendance & { sectionId: string | null })[];
}

export interface MonthFigures {
  sessions: number;
  came: number;
  didNotCome: number;
  visits: number;
  /** How many different people were expected at least once. */
  peopleExpected: number;
}

const times = (condition: SQL) => sql<number>`count(*) FILTER (WHERE ${condition})`.mapWith(Number);

/** A count of a Session that may have no records at all. */
const orNone = (counted: SQL.Aliased<number> | SQL<number>) =>
  sql<number>`coalesce(${counted}, 0)`.mapWith(Number);

/** The two columns of a record that everything here depends on. */
type Recorded = Record<'status' | 'isExpected', AnyPgColumn | SQL | SQL.Aliased>;

const cameTo = ({ status }: Recorded) => sql`${status} IN ('present', 'late')`;
const expectedAnd = ({ status, isExpected }: Recorded, was: AttendanceStatus) =>
  sql`${isExpected} AND ${status} = ${sql.raw(`'${was}'`)}`;

/**
 * The one place that decides what counts, and as what. Only closed Sessions do, by what was stored
 * when they closed or were corrected. Whoever was expected counts as what they were, and whoever came
 * without being expected as a visit, which has no part in a rate. A record without a status, which a
 * correction or a merge leaves behind, says nothing.
 */
const countsOf = (one: Recorded) => ({
  present: times(expectedAnd(one, 'present')).as('present'),
  late: times(expectedAnd(one, 'late')).as('late'),
  excused: times(expectedAnd(one, 'excused')).as('excused'),
  absent: times(expectedAnd(one, 'absent')).as('absent'),
  visits: times(sql`NOT ${one.isExpected} AND ${cameTo(one)}`).as('visits'),
});

/**
 * Counts attendance for the reports and the profile, so that all of them have the same numbers. It
 * limits everything to the Sections in which the user has `reports.view`.
 */
@Injectable()
export class AttendanceFigures {
  constructor(
    @Inject(Database) private readonly database: Database,
    @Inject(Clock) private readonly clock: Clock,
    @Inject(People) private readonly people: People,
  ) {}

  /** The Programs at which the user may see people: all of them, or those that their Sections attend. */
  async programs(access: Access): Promise<Pick<Program, 'id' | 'name'>[]> {
    const sections = access.sections('reports.view');
    const programs = await this.database.connection
      .select({ id: program.id, name: program.name, sectionIds: program.sectionIds })
      .from(program)
      .orderBy(sql`lower(${program.name})`);
    return programs.filter(
      ({ sectionIds }) => sectionIds === null || areAmong(sectionIds, sections),
    );
  }

  /**
   * Every closed Session, the last one first, and how the people of each Section were. A user limited
   * to Sections gets those of a Program for them, and others only if one of their people came.
   */
  async bySession(asked: AttendanceAsked, access: Access): Promise<SessionFigures[]> {
    const { sections, seen } = await this.#scope(asked, access);
    // Counted before the Sessions are joined to it. So the database reads the records once, and does
    // not look them up Session by Session, which took ten times as long for three years.
    const counted = this.database.connection
      .select({
        sessionId: seen.sessionId,
        sectionId: seen.sectionId,
        recorded: count().as('recorded'),
        ...countsOf(seen),
      })
      .from(seen)
      .groupBy(seen.sessionId, seen.sectionId)
      .as('counted');
    const rows = await this.database.connection
      .select({
        id: session.id,
        startsAt: session.startsAt,
        program: { id: program.id, name: program.name, sectionIds: program.sectionIds },
        sectionId: counted.sectionId,
        recorded: orNone(counted.recorded),
        present: orNone(counted.present),
        late: orNone(counted.late),
        excused: orNone(counted.excused),
        absent: orNone(counted.absent),
        visits: orNone(counted.visits),
      })
      .from(session)
      .innerJoin(program, eq(program.id, session.programId))
      .leftJoin(counted, eq(counted.sessionId, session.id))
      .where(held(asked))
      .orderBy(desc(session.startsAt), asc(program.name), asc(counted.sectionId));
    const sessions = new Map<string, SessionFigures>();
    for (const { id, startsAt, program: held, sectionId, recorded, ...figures } of rows) {
      const isTheirs = held.sectionIds !== null && areAmong(held.sectionIds, sections);
      if (sections !== 'all' && !isTheirs && recorded === 0) continue;
      const one = sessions.get(id) ?? {
        ...{ id, program: held, startsAt: startsAt.toISOString(), bySection: [] },
      };
      if (recorded > 0) one.bySection.push({ sectionId, ...figures });
      sessions.set(id, one);
    }
    return [...sessions.values()];
  }

  /** Everyone who has something recorded about them, in no order. */
  async byPerson(
    asked: AttendanceAsked & { missedInARow?: number | undefined; personId?: string },
    access: Access,
  ): Promise<PersonFigures[]> {
    const { seen } = await this.#scope(asked, access);
    const { personId, missedInARow: atLeast } = asked;
    const last = (condition: SQL) =>
      sql`max(${seen.startsAt}) FILTER (WHERE ${condition})`.mapWith(
        session.startsAt,
      ) as SQL<Date | null>;
    const people = this.database.connection
      .select({
        personId: seen.personId,
        ...countsOf(seen),
        absences: sql`array_agg(${seen.startsAt}) FILTER (WHERE ${expectedAnd(seen, 'absent')})`.as(
          'absences',
        ),
        lastExpected: last(sql`${seen.isExpected} AND ${cameTo(seen)}`).as('last_expected'),
        lastCame: last(cameTo(seen)).as('last_came'),
        lastOn: sql<Date>`max(${seen.startsAt})`.mapWith(session.startsAt).as('last_on'),
      })
      .from(seen)
      .where(personId ? eq(seen.personId, personId) : undefined)
      .groupBy(seen.personId)
      .as('people');
    const missedInARow = sql<number>`(SELECT count(*) FROM unnest(${people.absences}) AS missed (at)
      WHERE at > coalesce(${people.lastExpected}, '-infinity'))`.mapWith(Number);
    const rows = await this.database.connection
      .select({
        personId: people.personId,
        present: people.present,
        late: people.late,
        excused: people.excused,
        absent: people.absent,
        visits: people.visits,
        lastCame: people.lastCame,
        lastOn: people.lastOn,
        missedInARow,
      })
      .from(people)
      .where(atLeast === undefined ? undefined : gte(missedInARow, atLeast));
    return rows.map(({ lastCame: cameAt, lastOn, ...figures }) => ({
      ...figures,
      lastCameOn: cameAt && dateInAddisAbaba(cameAt),
      lastOn: dateInAddisAbaba(lastOn),
    }));
  }

  /** What is recorded about one person, one page of it, the last Session first. */
  async ofPerson(
    personId: string,
    { page, ...asked }: AttendanceAsked & { page: number },
    access: Access,
  ) {
    const { seen } = await this.#scope(asked, access);
    const items = await this.database.connection
      .select({
        sessionId: seen.sessionId,
        startsAt: seen.startsAt,
        program: { id: program.id, name: program.name },
        status: seen.status,
        isExpected: seen.isExpected,
      })
      .from(seen)
      .innerJoin(program, eq(program.id, seen.programId))
      .where(eq(seen.personId, personId))
      .orderBy(desc(seen.startsAt), asc(program.name))
      .limit(PAGE_SIZE)
      .offset((page - 1) * PAGE_SIZE);
    const [figures] = await this.byPerson({ ...asked, personId }, access);
    const { present, late, excused, absent, visits } = figures ?? NOTHING;
    return {
      items: items.map(({ startsAt, status, isExpected, ...item }) => ({
        ...item,
        startsAt: startsAt.toISOString(),
        status: status!,
        isExpected: isExpected!,
      })),
      total: present + late + excused + absent + visits,
      pageSize: PAGE_SIZE,
      ...{ present, late, excused, absent, visits },
      missedInARow: figures?.missedInARow ?? 0,
      lastCameOn: figures?.lastCameOn ?? null,
    };
  }

  /**
   * The whole school at the Sessions of these days that are Locked on a day, for `SchoolMonths`,
   * which decides when it may be told to whom. One query answers all of it, so nothing that happens
   * meanwhile is in one number and not in another.
   */
  async ofSchool(
    days: { from: IsoDate; to: IsoDate },
    { lockedOn }: { lockedOn: IsoDate },
  ): Promise<MonthFigures> {
    const counted = and(held(days), lt(session.lastDayToCorrect, lockedOn));
    const sessions = this.database.connection
      .select({ count: count() })
      .from(session)
      .where(counted);
    const people = this.database.connection
      .select(countsOf(record))
      .from(session)
      .innerJoin(record, eq(record.sessionId, session.id))
      .where(counted)
      .groupBy(record.personId)
      .as('people');
    const sum = (what: SQL) => sql<number>`coalesce(sum(${what}), 0)`.mapWith(Number);
    const wasExpected = sql`${people.present} + ${people.late} + ${people.excused} + ${people.absent}`;
    const [all] = await this.database.connection
      .select({
        sessions: sql<number>`(${sessions})`.mapWith(Number),
        came: sum(sql`${people.present} + ${people.late}`),
        didNotCome: sum(sql`${people.excused} + ${people.absent}`),
        visits: sum(sql`${people.visits}`),
        peopleExpected: times(sql`${wasExpected} > 0`),
      })
      .from(people);
    return all!;
  }

  /**
   * The records that count and that the user may see. For someone limited to Sections, two things
   * must hold: that the person belonged to one of them when the Session closed, and that they did on
   * its day by what is on record now. The first keeps closed Sessions as they were. The second is what
   * the page of the Session goes by, and without it a difference between the two would tell of someone
   * whose move was recorded later.
   */
  async #scope({ from, to, programId, sectionId }: AttendanceAsked, access: Access) {
    requirePeriod({ from, to }, this.clock.today());
    const reach = access.sections('reports.view');
    const sections =
      sectionId === undefined
        ? reach
        : reach === 'all' || reach.includes(sectionId)
          ? [sectionId]
          : [];
    const all = this.database.connection
      .select({
        ...{ sessionId: record.sessionId, programId: session.programId },
        ...{ startsAt: session.startsAt, personId: record.personId, sectionId: record.sectionId },
        ...{ status: record.status, isExpected: record.isExpected },
      })
      .from(session)
      .innerJoin(record, eq(record.sessionId, session.id))
      .$dynamic();
    const theirs =
      reach === 'all' ? undefined : await this.people.periodsInSections(reach, { from, to });
    const seen = (theirs ? all.innerJoin(...during(theirs)) : all)
      .where(
        and(
          held({ from, to, programId }),
          isNotNull(record.status),
          sections === 'all' ? undefined : inArray(record.sectionId, sections),
        ),
      )
      .as('seen');
    return { sections, seen };
  }
}

const NOTHING: Attendance = { present: 0, late: 0, excused: 0, absent: 0, visits: 0 };

/** On one of these days at the school, whether it was closed or not. */
export const begunIn = ({ from, to }: { from: IsoDate; to: IsoDate }): SQL | undefined =>
  and(gte(session.startsAt, startOfDay(from)), lt(session.startsAt, dayAfter(to)));

/** Closed, on one of these days, and of the Program. */
const held = ({ from, to, programId }: AttendanceAsked): SQL | undefined =>
  and(
    isNotNull(session.closedAt),
    begunIn({ from, to }),
    programId ? eq(session.programId, programId) : undefined,
  );

/** What to join, and how, to keep to the days on which people belonged somewhere. */
function during(
  periods: readonly { personId: string; startsOn: IsoDate; endsOn: IsoDate | null }[],
): [SQL, SQL] {
  const column = (valueOf: (period: (typeof periods)[number]) => string) =>
    sql.param(periods.map(valueOf));
  return [
    sql`unnest(
      ${column(({ personId }) => personId)}::uuid[],
      ${column(({ startsOn }) => startOfDay(startsOn).toISOString())}::timestamptz[],
      ${column(({ endsOn }) => (endsOn ? dayAfter(endsOn).toISOString() : 'infinity'))}::timestamptz[]
    ) AS theirs (person_id, since, until)`,
    sql`theirs.person_id = ${record.personId}
      AND ${session.startsAt} >= theirs.since AND ${session.startsAt} < theirs.until`,
  ];
}

const dayAfter = (day: IsoDate): Date => startOfDay(daysAfter(day, 1));

/** Whether one of the first is among the second. */
const areAmong = (sectionIds: readonly string[], sections: 'all' | readonly string[]): boolean =>
  sections === 'all' || sectionIds.some((id) => sections.includes(id));

function requirePeriod({ from, to }: { from: IsoDate; to: IsoDate }, today: IsoDate): void {
  if (to > today) {
    throw new ApiError(
      HttpStatus.BAD_REQUEST,
      'reports.day_in_future',
      'A report is about today or a day in the past',
      [{ path: 'to', message: 'must not be after today' }],
    );
  }
  if (from > to) {
    throw new ApiError(
      HttpStatus.BAD_REQUEST,
      'attendanceReports.ends_before_start',
      'The last day is before the first',
      [{ path: 'to', message: 'must not be before from' }],
    );
  }
}
