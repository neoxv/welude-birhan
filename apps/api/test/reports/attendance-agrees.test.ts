import type { SessionDetails } from '@wbssms/shared/attendance';
import { type Attendance, attendanceRate } from '@wbssms/shared/attendance-reports';
import { dateInAddisAbaba, daysAfter, type IsoDate } from '@wbssms/shared/calendar';
import { fullName } from '@wbssms/shared/people';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import {
  checkIn,
  closeSession,
  correct,
  createProgram,
  openSession,
} from '../support/attendance.ts';
import {
  historyOf,
  numbers,
  peopleOf,
  sessionsOf,
  summaryOf,
} from '../support/attendance-reports.ts';
import type { TestClient } from '../support/client.ts';
import {
  activation,
  decide,
  leave,
  move,
  signInAsHrHead,
  suspension,
  termination,
} from '../support/decisions.ts';
import { HONORARY_FORM, PERMANENT_FORM, registerMember } from '../support/membership.ts';
import { bornOn, register, YONAS } from '../support/people.ts';
import { queryAsOwner } from '../support/postgres.ts';
import { readCsv, readWorkbook, saved } from '../support/reports.ts';
import { ADULTS, INTERMEDIATES } from '../support/settings.ts';
import { startTestSystem, type TestSystem } from '../support/system.ts';
import { signInWith, YOUTH } from '../support/users.ts';

/**
 * A school in which everything happens by chance: check-ins, decisions for days past and to come,
 * and corrections. What the reports say is compared with loops over what is stored, written as
 * plainly as the rule is told, and with the pages of the Sessions.
 */

/** Chance that is the same in every run (mulberry32). */
let state = 25;
function chance(): number {
  state = (state + 0x6d2b79f5) | 0;
  let mixed = Math.imul(state ^ (state >>> 15), 1 | state);
  mixed = (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)) ^ mixed;
  return ((mixed ^ (mixed >>> 14)) >>> 0) / 4_294_967_296;
}
const oneOf = <T>(all: readonly T[]): T => all[Math.floor(chance() * all.length)]!;

interface Stored {
  session_id: string;
  program_id: string;
  starts_at: Date;
  closed_at: Date | null;
  person_id: string;
  status: string | null;
  is_expected: boolean;
  section_id: string | null;
}

const FIRST: IsoDate = '2026-12-20';
const WEEKS = 12;
const LAST = daysAfter(FIRST, WEEKS * 7);

let system: TestSystem;
let officer: TestClient;
let stored: Stored[];
let periods: { person_id: string; section_id: string; from: IsoDate; to: IsoDate | null }[];
let programs: string[];
const people: string[] = [];

beforeAll(async () => {
  system = await startTestSystem();
  officer = await signInWith(system, { role: 'hr_officer' });
  const head = await signInAsHrHead(system);
  programs = [
    await createProgram(system, 'Youth', [YOUTH]),
    await createProgram(system, 'Adults', [ADULTS]),
    await createProgram(system, 'Youth and Adults', [YOUTH, ADULTS]),
    await createProgram(system, 'Open to all'),
  ];
  const add = async () => {
    const letters = String.fromCharCode(97 + (people.length % 26), 97 + Math.floor(chance() * 26));
    const person = {
      ...bornOn(YONAS, chance() < 0.5 ? '2003-01-01' : '1980-01-01'),
      givenName: `Person${letters}`,
    };
    const form = oneOf([null, PERMANENT_FORM, PERMANENT_FORM, HONORARY_FORM]);
    people.push(
      form ? (await registerMember(officer, person, form)).id : await register(officer, person),
    );
  };
  for (let count = 0; count < 16; count += 1) await add();

  for (let week = 0; week < WEEKS; week += 1) {
    const day = daysAfter(FIRST, week * 7);
    system.clock.set(`${day}T05:00:00Z`);
    if (week % 3 === 1) await add();
    // Decisions with effect from days before and after. Those that the rules refuse are left out.
    for (let count = 0; count < 4; count += 1) {
      const from = daysAfter(day, Math.floor(chance() * 40) - 25);
      const decision = oneOf([
        leave(from, daysAfter(from, 20)),
        leave(from),
        activation(from),
        suspension(from, daysAfter(from, 15)),
        move(oneOf([YOUTH, ADULTS, INTERMEDIATES]), from),
        move(oneOf([YOUTH, ADULTS]), from),
        ...(chance() < 0.3 ? [await termination(head, from)] : []),
      ]);
      await decide(head, oneOf(people), decision);
    }
    for (const programId of programs.filter(() => chance() < 0.7)) {
      system.clock.set(`${day}T05:30:00Z`);
      const time = oneOf(['08:30', '09:00', '09:00']);
      const id = await openSession(officer, programId, { date: day, time });
      const isLateNow = chance() < 0.4;
      if (isLateNow) system.clock.set(`${day}T06:30:00Z`);
      for (const person of people) {
        // Whoever has left is refused.
        if (chance() < 0.45) await checkIn(officer, id, person).catch(() => undefined);
      }
      system.clock.set(`${day}T07:00:00Z`);
      if (chance() < 0.9) await closeSession(officer, id);
      for (let count = 0; count < 2; count += 1) {
        const status = oneOf(['present', 'late', 'excused', 'absent', null] as const);
        await correct(officer, id, oneOf(people), status);
      }
    }
  }
  system.clock.set(`${LAST}T09:00:00Z`);
  officer = await signInWith(system, { role: 'hr_officer' });

  stored = (await queryAsOwner(
    system.database,
    `SELECT session_id, program_id, starts_at, closed_at, person_id, status, is_expected, section_id
     FROM attendance.record JOIN attendance.session ON session.id = session_id`,
  )) as Stored[];
  periods = (await queryAsOwner(
    system.database,
    `SELECT person_id, section_id, starts_on::text AS from, ends_on::text AS to FROM people.section_period`,
  )) as typeof periods;
}, 120_000);
afterAll(() => system.stop());

interface Asked {
  from: IsoDate;
  to: IsoDate;
  programId?: string;
  sectionId?: string;
}

const dayOf = ({ starts_at }: Stored) => dateInAddisAbaba(starts_at);

/** What counts, for someone who may see all Sections or only these. */
function counting({ from, to, programId, sectionId }: Asked, reach?: string): Stored[] {
  const counting: Stored[] = [];
  for (const one of stored) {
    const day = dayOf(one);
    if (one.closed_at === null || one.status === null) continue;
    if (day < from || day > to) continue;
    if (programId && one.program_id !== programId) continue;
    if (sectionId && one.section_id !== sectionId) continue;
    if (reach) {
      const then = periods.find(
        (period) =>
          period.person_id === one.person_id &&
          period.from <= day &&
          (period.to === null || day <= period.to),
      );
      if (one.section_id !== reach || then?.section_id !== reach) continue;
    }
    counting.push(one);
  }
  return counting;
}

function count(records: Stored[]): Attendance {
  const total: Attendance = { present: 0, late: 0, excused: 0, absent: 0, visits: 0 };
  for (const { status, is_expected } of records) {
    if (is_expected) total[status as 'present'] += 1;
    else if (status === 'present' || status === 'late') total.visits += 1;
  }
  return total;
}

/** Goes back from the last Session until one to which they came. */
function missedInARow(records: Stored[]): number {
  let missed = 0;
  const latestFirst = [...records].sort((a, b) => b.starts_at.getTime() - a.starts_at.getTime());
  const times = [...new Set(latestFirst.map(({ starts_at }) => starts_at.getTime()))];
  for (const time of times) {
    const then = latestFirst.filter(
      ({ starts_at, is_expected }) => starts_at.getTime() === time && is_expected,
    );
    if (then.some(({ status }) => status === 'present' || status === 'late')) return missed;
    missed += then.filter(({ status }) => status === 'absent').length;
  }
  return missed;
}

const group = <K>(records: Stored[], keyOf: (one: Stored) => K) => {
  const groups = new Map<K, Stored[]>();
  for (const one of records) groups.set(keyOf(one), [...(groups.get(keyOf(one)) ?? []), one]);
  return groups;
};

const questions = (): Asked[] => [
  { from: FIRST, to: LAST },
  ...Array.from({ length: 12 }, () => {
    const from = daysAfter(FIRST, Math.floor(chance() * WEEKS * 5));
    return {
      from,
      to: [from, daysAfter(from, 14), LAST][Math.floor(chance() * 3)]!,
      ...(chance() < 0.4 && { programId: oneOf(programs) }),
      ...(chance() < 0.4 && { sectionId: oneOf([YOUTH, ADULTS, INTERMEDIATES]) }),
    };
  }),
];

test('there is something of everything to count', () => {
  const all = count(counting({ from: FIRST, to: LAST }));
  for (const [what, times] of Object.entries(all)) expect(times, what).toBeGreaterThan(10);
  expect(stored.some(({ status }) => status === null)).toBe(true);
  expect(stored.some(({ closed_at }) => closed_at === null)).toBe(true);
  for (const section of [YOUTH, ADULTS]) {
    const inSection = { from: FIRST, to: LAST, sectionId: section };
    // Of some, the move was recorded only after the Session.
    expect(counting(inSection, section).length).toBeLessThan(counting(inSection).length);
  }
});

describe.each([
  ['the whole school', undefined],
  ['Youth', YOUTH],
  ['Adults', ADULTS],
  ['Intermediates', INTERMEDIATES],
])('for %s', (_, reach) => {
  let browser: TestClient;
  beforeAll(async () => {
    browser = reach
      ? await signInWith(system, { role: 'section_head', sectionId: reach })
      : officer;
  });

  test('every report says what the plain count says', async () => {
    for (const asked of questions()) {
      const records = counting(asked, reach);

      const byPerson = await peopleOf(browser, asked);
      const expected = group(records, ({ person_id }) => person_id);
      expect(
        new Map(byPerson.items.map((one) => [one.person.id, [...numbers(one), one.missedInARow]])),
      ).toEqual(
        new Map(
          [...expected].map(([id, own]) => [id, [...numbers(count(own)), missedInARow(own)]]),
        ),
      );
      for (const { person, lastCameOn } of byPerson.items) {
        const days = expected
          .get(person.id)!
          .filter(({ status }) => status === 'present' || status === 'late')
          .map(dayOf);
        expect(lastCameOn).toBe(days.sort().at(-1) ?? null);
      }

      const { items: sessions, total } = await sessionsOf(browser, asked);
      expect(total).toBe(sessions.length);
      const ofSessions = group(records, ({ session_id }) => session_id);
      for (const one of sessions) {
        expect(numbers(one)).toEqual(numbers(count(ofSessions.get(one.id) ?? [])));
      }
      expect(new Set(sessions.map(({ id }) => id))).toEqual(
        new Set([...sessions.map(({ id }) => id), ...ofSessions.keys()]),
      );

      const summary = await summaryOf(browser, asked);
      expect(summary.total).toEqual(count(records));
      expect(summary.sessions).toBe(total);
      for (const { sectionId, ...one } of summary.bySection) {
        expect(numbers(one)).toEqual(
          numbers(count(records.filter(({ section_id }) => section_id === sectionId))),
        );
      }
      for (const { program, ...one } of summary.byProgram) {
        expect(numbers(one)).toEqual(
          numbers(count(records.filter(({ program_id }) => program_id === program.id))),
        );
      }
      for (const rows of [summary.bySection, summary.byProgram] as Attendance[][]) {
        const sums = rows.reduce(
          (sum, row) => numbers(row).map((times, index) => times + sum[index]!),
          [0, 0, 0, 0, 0],
        );
        expect(sums).toEqual(numbers(summary.total));
      }
    }
  });

  test('the files have the numbers of the pages', async () => {
    const asked = { from: FIRST, to: LAST };
    const { items } = await peopleOf(browser, asked);
    const { file } = await saved(browser, 'attendance/people', { ...asked, format: 'csv' });
    const cell = (value: number | null) => (value === null ? '' : String(value));
    expect(
      readCsv(file)
        .slice(1)
        .map((row) => [row[0], ...row.slice(4, 11)]),
    ).toEqual(
      items.map((one) => [
        fullName(one.person),
        ...[one.present, one.late, one.excused, one.absent].map(cell),
        ...[cell(attendanceRate(one)), cell(one.visits), cell(one.missedInARow)],
      ]),
    );
    const { total } = await summaryOf(browser, asked);
    const sums = [
      ...[total.present, total.late, total.excused, total.absent],
      ...[attendanceRate(total), total.visits],
    ];
    for (const report of ['attendance/summary', 'attendance/sessions'] as const) {
      const xlsx = await saved(browser, report, { ...asked, format: 'xlsx' });
      const [sheet] = await readWorkbook(xlsx.file);
      const totals = sheet!.rows.filter(([first]) => first === 'Total');
      expect(totals).toHaveLength(report === 'attendance/summary' ? 2 : 1);
      for (const row of totals) expect(row.slice(-6)).toEqual(sums);
    }
  });

  test('the profile of each person has the numbers of the report', async () => {
    const asked = { from: FIRST, to: LAST };
    const { items } = await peopleOf(browser, asked);
    for (const { person, mayOpen, ...one } of items) {
      if (!mayOpen) continue;
      const history = await historyOf(browser, person.id, asked);
      expect(history).toMatchObject(one);
      const { items: rows } = history;
      expect(
        rows.map(({ sessionId, status, isExpected }) => [sessionId, status, isExpected]),
      ).toEqual(
        expect.arrayContaining(
          counting(asked, reach)
            .filter(({ person_id }) => person_id === person.id)
            .map(({ session_id, status, is_expected }) => [session_id, status, is_expected]),
        ),
      );
      expect(history.total).toBe(rows.length);
    }
  });

  test('so does the page of each Session', async () => {
    const { items } = await sessionsOf(browser, { from: FIRST, to: LAST });
    let compared = 0;
    for (const one of items) {
      const { status, body } = await browser.get(`/api/attendance/sessions/${one.id}`);
      if (status === 403) continue;
      const page = body as SessionDetails;
      compared += 1;
      expect([one.excused + one.absent, one.excused]).toEqual([
        page.closing!.didNotCome,
        page.closing!.excused,
      ]);
      // The page also counts guests from elsewhere, whom a Section Head is not told about here.
      const came = one.present + one.late + one.visits;
      if (reach) expect(came).toBeLessThanOrEqual(page.present + page.late);
      else expect(came).toBe(page.present + page.late);
    }
    expect(compared).toBeGreaterThan(reach === INTERMEDIATES ? -1 : 5);
  });
});
