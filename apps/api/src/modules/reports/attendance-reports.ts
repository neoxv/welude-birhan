import { Inject, Injectable } from '@nestjs/common';
import type { Access } from '@wbssms/shared/access';
import {
  type Attendance,
  attendanceRate,
  type AttendanceReport,
  type AttendanceSummary,
  type PeopleAttendanceList,
  type PeopleAttendanceQuery,
  type PeopleAttendanceReport,
  type SchoolAttendance,
  type SessionAttendance,
  type SessionAttendanceList,
  type SessionAttendanceQuery,
} from '@wbssms/shared/attendance-reports';
import { daysAfter, type IsoDate, monthsAfter, toGregorian } from '@wbssms/shared/calendar';
import { fullName } from '@wbssms/shared/people';
import { Clock } from '../../platform/clock.ts';
import { AttendanceFigures, type PersonFigures, type SessionFigures } from '../attendance/index.ts';
import { People, type PersonOnDay } from '../people/index.ts';
import { Sections } from '../settings/index.ts';
import { Turns } from './turns.ts';

const PAGE_SIZE = 50;

/**
 * So many reports are counted at once, so that they leave the database free for the door. This line is
 * not that of the files: a file has its turn there while it waits here, and pages wait only here.
 */
const AT_ONCE = 2;

/**
 * With fewer people expected in a month, whoever sees totals alone is not told how often they did not
 * come. The log says who was checked in, so among a few it would soon be clear who was not.
 */
const FEWEST_EXPECTED = 10;

export type PersonCounted = PersonFigures & { person: PersonOnDay };

/** Who comes to the Sessions, counted by Session, person, Section and Program. */
@Injectable()
export class AttendanceReports {
  readonly #turns = new Turns(AT_ONCE);

  constructor(
    @Inject(Clock) private readonly clock: Clock,
    @Inject(AttendanceFigures) private readonly figures: AttendanceFigures,
    @Inject(People) private readonly people: People,
    @Inject(Sections) private readonly sections: Sections,
  ) {}

  /** One query answers all of it, so its parts always fit together. */
  async summary(asked: AttendanceReport, access: Access): Promise<AttendanceSummary> {
    const sessions = await this.#turns.take({}, () => this.figures.bySession(asked, access));
    const reach = access.sections('reports.view');
    const all = sessions.flatMap(({ bySection }) => bySection);
    const shown = (await this.sections.on(this.clock.today()))
      .map(({ id }) => id)
      .filter((id) => reach === 'all' || reach.includes(id))
      .filter((id) => asked.sectionId === undefined || asked.sectionId === id);
    const programs = new Map(sessions.map(({ program }) => [program.id, program]));
    return {
      sessions: sessions.length,
      total: sumOf(all),
      bySection: [...shown, null].flatMap((sectionId) => {
        const those = all.filter((one) => one.sectionId === sectionId);
        return sectionId === null && those.length === 0 ? [] : [{ sectionId, ...sumOf(those) }];
      }),
      byProgram: [...programs.values()]
        .sort((one, other) => one.name.localeCompare(other.name, 'en'))
        .map((program) => {
          const those = sessions.filter((one) => one.program.id === program.id);
          return { program, sessions: those.length, ...sumOf(those.flatMap((s) => s.bySection)) };
        }),
    };
  }

  /** Every Session, the last one first. */
  async allSessions(asked: AttendanceReport, access: Access): Promise<SessionAttendance[]> {
    const sessions = await this.#turns.take({}, () => this.figures.bySession(asked, access));
    return sessions.map(({ bySection, ...one }: SessionFigures) => ({
      ...one,
      ...sumOf(bySection),
    }));
  }

  async sessions(
    { page, ...asked }: SessionAttendanceQuery,
    access: Access,
  ): Promise<SessionAttendanceList> {
    return pageOf(await this.allSessions(asked, access), page);
  }

  /** Everyone, in the order asked for. */
  async allPeople(asked: PeopleAttendanceReport, access: Access): Promise<PersonCounted[]> {
    const figures = await this.#turns.take({}, () => this.figures.byPerson(asked, access));
    const people = await this.#peopleOf(figures, asked.to, access);
    const counted = figures.flatMap((one) => {
      const person = people.get(one.personId);
      return person ? [{ ...one, person }] : [];
    });
    const byName = new Intl.Collator('en').compare;
    counted.sort((one, other) => byName(fullName(one.person), fullName(other.person)));
    if (asked.order === 'rate') {
      const rate = new Map(counted.map((one) => [one, exactRate(one)]));
      counted.sort((one, other) => rate.get(one)! - rate.get(other)!);
    }
    return counted;
  }

  async list(
    { page, ...asked }: PeopleAttendanceQuery,
    access: Access,
  ): Promise<PeopleAttendanceList> {
    const { items, ...rest } = pageOf(await this.allPeople(asked, access), page);
    const today = await this.people.stillThere(items.map(({ personId }) => personId));
    return {
      ...rest,
      items: items.map((item) => ({
        ...item,
        mayOpen: access.may('basic_details.view', today.get(item.personId)!),
      })),
    };
  }

  /** The months of an Ethiopian year that are over. The caller checks `reports.view_totals`. */
  async school({ year }: { year: number }): Promise<SchoolAttendance> {
    const begins = toGregorian({ year, month: 1, day: 1 });
    const months = Array.from({ length: 12 }, (_, index) => ({
      from: monthsAfter(begins, index),
      to: daysAfter(monthsAfter(begins, index + 1), -1),
    })).filter(({ to }) => to < this.clock.today());
    const figures = await this.#turns.take({}, () => this.figures.ofSchool(months));
    return {
      year,
      months: months.map((month, index) => {
        const { peopleExpected, didNotCome, ...counted } = figures[index]!;
        return {
          ...{ ...month, ...counted },
          didNotCome: peopleExpected < FEWEST_EXPECTED ? null : didNotCome,
        };
      }),
    };
  }

  /**
   * These people as they were on the last day of the report. Someone whom the user may not see on
   * that day, because they belong to another Section by then, is as on the last day that counted.
   */
  async #peopleOf(
    figures: readonly PersonFigures[],
    day: IsoDate,
    access: Access,
  ): Promise<Map<string, PersonOnDay>> {
    const people = await this.people.byIds(
      figures.map(({ personId }) => personId),
      day,
    );
    const elsewhere = new Map<IsoDate, string[]>();
    for (const { personId, lastOn } of figures) {
      if (access.may('reports.view', people.get(personId) ?? { sectionId: null })) continue;
      elsewhere.set(lastOn, [...(elsewhere.get(lastOn) ?? []), personId]);
    }
    for (const [lastDay, ids] of elsewhere) {
      for (const [id, person] of await this.people.byIds(ids, lastDay)) people.set(id, person);
    }
    return people;
  }
}

/** To put the lowest first, and those without a rate last. */
function exactRate({ present, late, absent }: Attendance): number {
  const isCounted = attendanceRate({ present, late, absent }) !== null;
  return isCounted ? (present + late) / (present + late + absent) : 2;
}

export function sumOf(all: readonly Attendance[]): Attendance {
  const total = { present: 0, late: 0, excused: 0, absent: 0, visits: 0 };
  for (const one of all) {
    for (const what of Object.keys(total) as (keyof Attendance)[]) total[what] += one[what];
  }
  return total;
}

const pageOf = <T>(all: readonly T[], page: number) => ({
  items: all.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE),
  total: all.length,
  pageSize: PAGE_SIZE,
});
