import { Inject, Injectable } from '@nestjs/common';
import type { Access } from '@wbssms/shared/access';
import {
  type Attendance,
  attendanceRate,
  type AttendanceReport,
  type AttendanceSummaryFile,
  type PeopleAttendanceFile,
  type SchoolAttendanceFile,
  type SessionAttendanceFile,
  sumOfMonths,
} from '@wbssms/shared/attendance-reports';
import {
  dateInAddisAbaba,
  daysAfter,
  type IsoDate,
  type ReadText,
  timeInAddisAbaba,
  toGregorian,
} from '@wbssms/shared/calendar';
import { nameOf } from '@wbssms/shared/settings';
import type { User } from '../../platform/access.ts';
import { Clock } from '../../platform/clock.ts';
import { AttendanceFigures } from '../attendance/index.ts';
import { type Json, SENSITIVE } from '../audit/index.ts';
import { Sections } from '../settings/index.ts';
import { AttendanceReports, sumOf } from './attendance-reports.ts';
import type { Cell, Column, ReportContent, Writer } from './report-content.ts';
import { ReportFiles } from './report-files.ts';

/** The reports on attendance as files. */
@Injectable()
export class AttendanceFiles {
  constructor(
    @Inject(Clock) private readonly clock: Clock,
    @Inject(AttendanceReports) private readonly reports: AttendanceReports,
    @Inject(AttendanceFigures) private readonly figures: AttendanceFigures,
    @Inject(Sections) private readonly sections: Sections,
    @Inject(ReportFiles) private readonly files: ReportFiles,
  ) {}

  summary({ format, ...asked }: AttendanceSummaryFile, user: User, access: Access) {
    return this.files.make(
      { report: 'attendance_summary', format, day: asked.to, filters: filtersOf(asked) },
      user,
      access,
      async (writer) => {
        const { t } = writer;
        const { sessions, total, bySection, byProgram } = await this.reports.summary(asked, access);
        const sectionName = await this.#sectionNames(t);
        const table = (title: string, rows: Cell[][]) => ({
          title,
          columns: [{ label: title, width: 45 }, ...numberColumns(t)],
          rows,
          total: [t('reports:summary.total', {}), ...cellsOf(total)],
        });
        return {
          title: t('reports:names.attendance_summary', {}),
          about: [
            ...(await this.#about(asked, access, writer)),
            [t('attendanceReports:sessions.title', {}), sessions],
          ],
          empty: t('attendanceReports:sessions.none', {}),
          tables: [
            table(
              t('people:fields.sectionId', {}),
              bySection.map((one) => [sectionName(one.sectionId), ...cellsOf(one)]),
            ),
            table(
              t('attendance:fields.programId', {}),
              byProgram.map((one) => [one.program.name, ...cellsOf(one)]),
            ),
          ],
        };
      },
    );
  }

  sessions({ format, ...asked }: SessionAttendanceFile, user: User, access: Access) {
    return this.files.make(
      { report: 'attendance_sessions', format, day: asked.to, filters: filtersOf(asked) },
      user,
      access,
      async (writer) => {
        const { t, showDate } = writer;
        const sessions = await this.reports.allSessions(asked, access);
        return {
          title: t('reports:names.attendance_sessions', {}),
          about: await this.#about(asked, access, writer),
          empty: t('attendanceReports:sessions.none', {}),
          tables: [
            {
              title: t('attendance:fields.startsAt', {}),
              columns: [
                { label: t('attendance:fields.startsAt', {}), width: 45 },
                { label: t('attendance:fields.programId', {}), width: 40 },
                ...numberColumns(t),
              ],
              rows: sessions.map(({ startsAt, program, ...one }) => {
                const start = new Date(startsAt);
                const date = showDate(dateInAddisAbaba(start));
                return [
                  t('calendar:moment', { date, time: timeInAddisAbaba(start) }),
                  program.name,
                  ...cellsOf(one),
                ];
              }),
              total: [t('reports:summary.total', {}), null, ...cellsOf(sumOf(sessions))],
            },
          ],
        };
      },
    );
  }

  people({ format, ...asked }: PeopleAttendanceFile, user: User, access: Access) {
    return this.files.make(
      { report: 'attendance_people', format, day: asked.to, filters: filtersOf(asked) },
      user,
      access,
      async (writer) => {
        const { t, showDate } = writer;
        const people = await this.reports.allPeople(asked, access);
        const sectionName = await this.#sectionNames(t);
        return {
          title: t('reports:names.attendance_people', {}),
          about: [
            ...(await this.#about(asked, access, writer)),
            [t('reports:summary.people', {}), people.length],
          ],
          tables: [
            {
              columns: [
                { label: t('people:fields.sectionId', {}), width: 26 },
                { label: t('membership:fields.status', {}), width: 22 },
                ...numberColumns(t),
                { label: t('attendanceReports:people.missedInARow', {}), width: 20 },
                { label: t('attendanceReports:people.lastCameOn', {}), width: 32 },
              ],
              people: people.map(({ person, missedInARow, lastCameOn, ...one }) => ({
                person,
                cells: [
                  sectionName(person.sectionId),
                  person.status && t(`membership:statuses.${person.status}`, {}),
                  ...cellsOf(one),
                  missedInARow,
                  lastCameOn && showDate(lastCameOn),
                ],
              })),
            },
          ],
        };
      },
    );
  }

  /** The caller checks `reports.view_totals`. */
  school({ year, format }: SchoolAttendanceFile, user: User, access: Access) {
    const [lastDay, today] = [
      daysAfter(toGregorian({ year: year + 1, month: 1, day: 1 }), -1),
      this.clock.today(),
    ];
    const day = lastDay < today ? lastDay : today;
    return this.files.make(
      { report: 'school_attendance', format, day, filters: { year } },
      user,
      access,
      async ({ t, showDate }) => {
        const { months, waiting } = await this.reports.school({ year });
        const total = sumOfMonths(months);
        const column = (label: string) => ({ label, width: 28 });
        const few = t('attendanceReports:school.few', {});
        const days = ({ from, to }: { from: IsoDate; to: IsoDate }) =>
          t('attendanceReports:period.days', { from: showDate(from), to: showDate(to) });
        return {
          title: t('attendanceReports:school.title', {}),
          about: [
            [t('reports:fields.year', {}), t('calendar:ethiopian.year', { year })],
            [t('attendanceReports:school.counted', {}), t('attendanceReports:school.about', {})],
            ...waiting.map((month): ReportContent['about'][number] => [
              t('attendanceReports:school.waiting', {}),
              days(month),
            ]),
          ],
          empty: t('attendanceReports:school.none', {}),
          tables: [
            {
              title: t('attendanceReports:school.month', {}),
              columns: [
                { label: t('attendanceReports:school.month', {}), width: 70 },
                column(t('attendanceReports:sessions.title', {})),
                column(t('attendanceReports:school.came', {})),
                column(t('attendanceReports:school.didNotCome', {})),
                column(t('attendanceReports:numbers.visits', {})),
              ],
              rows: months.map(({ sessions, came, didNotCome, visits, ...month }) => [
                days(month),
                ...[sessions, came, didNotCome ?? few, visits],
              ]),
              total: [
                t('reports:summary.total', {}),
                ...[total.sessions, total.came, total.didNotCome ?? few, total.visits],
              ],
            },
          ],
        };
      },
    );
  }

  /** The period, the filters, the Sections if the user does not see all, and what the rate means. */
  async #about(
    { from, to, programId, sectionId, ...more }: AttendanceReport & { missedInARow?: number },
    access: Access,
    { t, showDate }: Writer,
  ): Promise<ReportContent['about']> {
    const sectionName = await this.#sectionNames(t);
    const sections = access.sections('reports.view');
    const program =
      programId && (await this.figures.programs(access)).find(({ id }) => id === programId);
    const about: (ReportContent['about'][number] | false | undefined | '')[] = [
      [
        t('attendanceReports:period.label', {}),
        t('attendanceReports:period.days', { from: showDate(from), to: showDate(to) }),
      ],
      sections !== 'all' && [
        t('reports:file.only', {}),
        sections.map((id) => sectionName(id)).join(', '),
      ],
      sectionId && [t('reports:fields.sectionId', {}), sectionName(sectionId)],
      programId && [t('attendance:fields.programId', {}), program ? program.name : ''],
      more.missedInARow !== undefined && [
        t('reports:fields.missedInARow', {}),
        String(more.missedInARow),
      ],
      [t('attendanceReports:numbers.rate', {}), t('attendanceReports:rate.explanation', {})],
    ];
    return about.filter((one) => !!one);
  }

  async #sectionNames(t: ReadText): Promise<(id: string | null) => string> {
    const sections = await this.sections.on(this.clock.today());
    const names = new Map(sections.map((one) => [one.id, nameOf(t, 'sections', one)]));
    return (id) => (id && names.get(id)) || t('reports:summary.noSection', {});
  }
}

/** For the log. How often someone was absent says something about whoever is found. */
function filtersOf({
  from,
  programId,
  sectionId,
  missedInARow,
}: AttendanceReport & { missedInARow?: number | undefined }): Record<string, Json> & {
  from: IsoDate;
} {
  return {
    from,
    ...(programId && { programId }),
    ...(sectionId && { sectionId }),
    ...(missedInARow !== undefined && { missedInARow: SENSITIVE }),
  };
}

const numberColumns = (t: ReadText): Column[] =>
  (['present', 'late', 'excused', 'absent', 'rate', 'visits'] as const).map((column) => ({
    label: t(`attendanceReports:numbers.${column}`, {}),
    width: column === 'visits' ? 24 : 18,
  }));

/** In the order of `numberColumns`. Without a rate, its cell is empty. */
const cellsOf = (one: Attendance): Cell[] => [
  ...[one.present, one.late, one.excused, one.absent],
  ...[attendanceRate(one), one.visits],
];
