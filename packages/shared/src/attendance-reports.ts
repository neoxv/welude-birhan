import { z } from 'zod';
import { AttendanceStatus, Program } from './attendance.ts';
import { IsoDate, yearRange } from './calendar.ts';
import { PersonSummary } from './people.ts';
import { ReportFormat, SummaryFormat } from './reports.ts';

/**
 * How people were at closed Sessions. The first four are about those who were expected, so each
 * person at each Session is counted once. No other Session is counted: see `attendance-figures.ts`.
 */
export const Attendance = z.object({
  present: z.int(),
  late: z.int(),
  excused: z.int(),
  absent: z.int(),
  /** How often someone came who was not expected, such as to an open Program. */
  visits: z.int(),
});
export type Attendance = z.infer<typeof Attendance>;

type Expected = Pick<Attendance, 'present' | 'late' | 'absent'>;

/**
 * The attendance rate in percent: of the times that someone was expected and not excused, how often
 * they came, late or not. Null if there was no such time, which is not the same as 0%.
 */
export function exactAttendanceRate({ present, late, absent }: Expected): number | null {
  const counted = present + late + absent;
  return counted === 0 ? null : (100 * (present + late)) / counted;
}

/** The same in whole percent, which is what people see. */
export function attendanceRate(attendance: Expected): number | null {
  const rate = exactAttendanceRate(attendance);
  return rate === null ? null : Math.round(rate);
}

/** Which Sessions and which people a report on attendance is about. Both days are included. */
export const AttendanceReport = z.object({
  from: IsoDate,
  /** Not after today. */
  to: IsoDate,
  programId: z.uuid().optional(),
  /** The Section that people belonged to on the day of the Session. */
  sectionId: z.uuid().optional(),
});
export type AttendanceReport = z.infer<typeof AttendanceReport>;

const ProgramName = Program.pick({ id: true, name: true });

/** The Programs that a report can be limited to. Ordered by name. */
export const ReportedPrograms = z.object({ items: z.array(ProgramName) });

/** Two ways to count the same. The rows of each add up to `total`. */
export const AttendanceSummary = z.object({
  /** How many closed Sessions there were. */
  sessions: z.int(),
  total: Attendance,
  /** Null for who came and had no Section. That row is there only if it counts someone. */
  bySection: z.array(Attendance.extend({ sectionId: z.uuid().nullable() })),
  byProgram: z.array(Attendance.extend({ program: ProgramName, sessions: z.int() })),
});
export type AttendanceSummary = z.infer<typeof AttendanceSummary>;

const Page = z.int().min(1).default(1);
const paged = <T extends z.ZodType>(item: T) =>
  z.object({
    items: z.array(item),
    /** How many there are on all pages. */
    total: z.int(),
    pageSize: z.int(),
  });

export const SessionAttendanceQuery = AttendanceReport.extend({ page: Page });
export type SessionAttendanceQuery = z.infer<typeof SessionAttendanceQuery>;

export const SessionAttendance = Attendance.extend({
  id: z.uuid(),
  program: Program,
  startsAt: z.iso.datetime(),
});
export type SessionAttendance = z.infer<typeof SessionAttendance>;

/** The last one first. */
export const SessionAttendanceList = paged(SessionAttendance);
export type SessionAttendanceList = z.infer<typeof SessionAttendanceList>;

/** What tells whether someone is drifting away, besides the numbers. */
export const Drift = z.object({
  /**
   * How often they were Absent since they last came as expected, by the end of the period. Sessions
   * at which they were Excused are passed over, and one to which they were not expected ends nothing.
   */
  missedInARow: z.int(),
  /** The last day in the period on which they came to anything, or null. */
  lastCameOn: IsoDate.nullable(),
});
export type Drift = z.infer<typeof Drift>;

export const PeopleOrder = z.enum(['name', 'rate']);
export type PeopleOrder = z.infer<typeof PeopleOrder>;

export const PeopleAttendanceReport = AttendanceReport.extend({
  /** Only those who were Absent at least so often in a row. Whoever was expected less often is not found. */
  missedInARow: z.int().min(1).max(99).optional(),
  /** By name, or the lowest rate first and those without one last. */
  order: PeopleOrder.default('name'),
});
export type PeopleAttendanceReport = z.infer<typeof PeopleAttendanceReport>;
export const PeopleAttendanceQuery = PeopleAttendanceReport.extend({ page: Page });
export type PeopleAttendanceQuery = z.infer<typeof PeopleAttendanceQuery>;

export const PersonAttendance = Attendance.extend({
  /**
   * As they were on the last day of the period. For a user limited to Sections, whoever has left
   * those by then is as on the last day that counts here.
   */
  person: PersonSummary,
  ...Drift.shape,
  /** Whether the user may open their profile today. */
  mayOpen: z.boolean(),
});
export type PersonAttendance = z.infer<typeof PersonAttendance>;

/** Whoever has something recorded about them in the period. */
export const PeopleAttendanceList = paged(PersonAttendance);
export type PeopleAttendanceList = z.infer<typeof PeopleAttendanceList>;

export const AttendanceSummaryFile = AttendanceReport.extend({ format: SummaryFormat });
export type AttendanceSummaryFile = z.infer<typeof AttendanceSummaryFile>;
export const SessionAttendanceFile = AttendanceReport.extend({ format: ReportFormat });
export type SessionAttendanceFile = z.infer<typeof SessionAttendanceFile>;
export const PeopleAttendanceFile = PeopleAttendanceReport.extend({ format: ReportFormat });
export type PeopleAttendanceFile = z.infer<typeof PeopleAttendanceFile>;

export const AttendanceHistoryQuery = z.object({
  from: IsoDate,
  to: IsoDate,
  page: z.coerce.number().int().min(1).default(1),
});
export type AttendanceHistoryQuery = z.infer<typeof AttendanceHistoryQuery>;

/**
 * What is recorded about one person at closed Sessions, the last one first. For a user limited to
 * Sections, only of days on which the person belonged to one of them.
 */
export const AttendanceHistory = paged(
  z.object({
    sessionId: z.uuid(),
    program: ProgramName,
    startsAt: z.iso.datetime(),
    status: AttendanceStatus,
    isExpected: z.boolean(),
  }),
).extend({ ...Attendance.shape, ...Drift.shape });
export type AttendanceHistory = z.infer<typeof AttendanceHistory>;

/**
 * The whole school in one Ethiopian year, for whoever may not see names. It takes nothing else: a
 * single day, Program or Section would soon tell about a single person.
 */
export const SchoolAttendanceQuery = z.strictObject({
  year: z.coerce.number().int().min(yearRange.first).max(yearRange.last),
});
export type SchoolAttendanceQuery = z.infer<typeof SchoolAttendanceQuery>;
export const SchoolAttendanceFile = z.strictObject({
  year: z.int().min(yearRange.first).max(yearRange.last),
  format: SummaryFormat,
});
export type SchoolAttendanceFile = z.infer<typeof SchoolAttendanceFile>;

/**
 * The months that are over, the first one first. The days of Pagume belong to Nehase. The numbers of
 * a month never change, whatever is corrected, merged or closed later.
 */
export const SchoolAttendance = z.object({
  year: z.int(),
  months: z.array(
    z.object({
      from: IsoDate,
      to: IsoDate,
      sessions: z.int(),
      /** How often someone who was expected came. */
      came: z.int(),
      /**
       * How often someone who was expected did not. Who was Excused is not told apart, because that
       * would tell of a leave. Null if so few people were expected that it would tell of them.
       */
      didNotCome: z.int().nullable(),
      visits: z.int(),
    }),
  ),
  /** Months that are over, but have a Session that can still be closed or corrected. */
  waiting: z.array(z.object({ from: IsoDate, to: IsoDate })),
});
export type SchoolAttendance = z.infer<typeof SchoolAttendance>;

/** What the months add up to. A month in which it is not told how many did not come adds nothing. */
export function sumOfMonths(months: SchoolAttendance['months']) {
  const add = (of: (month: SchoolAttendance['months'][number]) => number | null) =>
    months.reduce((sum, month) => sum + (of(month) ?? 0), 0);
  return {
    sessions: add(({ sessions }) => sessions),
    came: add(({ came }) => came),
    didNotCome: months.some(({ didNotCome }) => didNotCome !== null)
      ? add(({ didNotCome }) => didNotCome)
      : null,
    visits: add(({ visits }) => visits),
  };
}
