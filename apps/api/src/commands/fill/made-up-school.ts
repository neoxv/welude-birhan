import type { NestExpressApplication } from '@nestjs/platform-express';
import type { SessionPeople } from '@wbssms/shared/attendance';
import { daysAfter, type IsoDate, momentAt, startOfWeek } from '@wbssms/shared/calendar';
import { ImportColumn } from '@wbssms/shared/import';
import type { Role } from '@wbssms/shared/identity';
import type { ListItem, Section } from '@wbssms/shared/settings';
import { Secret, TOTP } from 'otpauth';
import writeExcelFile from 'write-excel-file/node';
import { CardCodes } from '../../modules/cards/index.ts';
import { Clock } from '../../platform/clock.ts';
import { DailyJobs } from '../../platform/daily-jobs.ts';
import { textsIn } from '../../platform/texts.ts';
import { Chance } from './chance.ts';
import { Desk } from './desk.ts';
import { MadeUpPeople, type MadeUpPerson, SPELLINGS } from './made-up-people.ts';

const english = textsIn('en');

/** How far back the attendance goes, and how far ahead Sessions are planned. */
const WEEKS = 12;
const WEEKS_AHEAD = 4;
/** How many requests are made at once, as if so many people worked. */
const AT_ONCE = 8;

/** Twenty with the System Administrator, as many as the system is designed for. */
const STAFF: readonly { name: string; role: Role; count: number }[] = [
  { name: 'records', role: 'records_officer', count: 3 },
  { name: 'hr', role: 'hr_officer', count: 2 },
  { name: 'hr-head', role: 'hr_head', count: 1 },
  { name: 'door', role: 'attendance_operator', count: 7 },
  { name: 'head-of', role: 'section_head', count: 5 },
  { name: 'auditor', role: 'auditor', count: 1 },
];

/** The time that the system believes it is while it is being filled. */
export class MovableClock extends Clock {
  #now: Date;

  constructor(now: Date) {
    super();
    this.#now = now;
  }

  now(): Date {
    return this.#now;
  }

  set(now: Date): void {
    this.#now = now;
  }
}

interface Recorded extends MadeUpPerson {
  id: string;
  /** How likely they come, and the week from which they do not any more. */
  comes: number;
  leavesIn: number;
}

/**
 * Lives through twelve weeks of a made-up school. It works the way the staff do, with requests to the
 * API as a user with the right role, at the time when each thing would have happened. So every rule
 * holds for what it leaves behind, and the audit log tells the same story.
 */
export class MadeUpSchool {
  readonly #chance = new Chance();
  readonly #url: string;
  readonly #today: IsoDate;
  readonly #present: Date;
  /** The first of the Sundays. */
  readonly #firstSunday: IsoDate;
  readonly #desks = new Map<string, Desk>();
  readonly usernames: { username: string; role: Role }[] = [];

  constructor(
    private readonly app: NestExpressApplication,
    private readonly clock: MovableClock,
    url: string,
    private readonly administrator: { username: string; password: string },
    private readonly tell: (what: string) => void,
  ) {
    this.#url = url;
    this.#present = clock.now();
    this.#today = clock.today();
    this.#firstSunday = MadeUpSchool.firstSunday(this.#today);
  }

  /** The day before the first Sunday, on which the school begins to use the system. */
  static firstDay(today: IsoDate): IsoDate {
    return daysAfter(MadeUpSchool.firstSunday(today), -4);
  }

  /** So that the last of the Sundays is before today. */
  static firstSunday(today: IsoDate): IsoDate {
    const monday = startOfWeek(today);
    return daysAfter(monday, -1 - 7 * (WEEKS - 1));
  }

  async live(size: number): Promise<{ people: number; checkIns: number }> {
    this.#at(MadeUpSchool.firstDay(this.#today), '09:00');
    const sections = await this.#hireStaff();
    this.tell(`Registering ${size} made-up people`);
    const people = await this.#importPeople(size);
    await this.#linkHrHead(people);
    const programs = await this.#planSessions(sections);
    let checkIns = 0;
    for (let week = 0; week < WEEKS; week++) {
      const sunday = daysAfter(this.#firstSunday, 7 * week);
      this.tell(`Attendance of week ${week + 1} of ${WEEKS}`);
      checkIns += await this.#holdSessions(programs, people, sunday, week);
      this.#at(daysAfter(sunday, 1), '10:00');
      if (this.#present < this.clock.now()) break;
      await this.#dayAtTheOffice(people, sunday, week);
    }
    this.clock.set(this.#present);
    await this.#resembleOthers(people);
    await this.app.get(DailyJobs).run();
    return { people: people.length, checkIns };
  }

  #at(day: IsoDate, time: string): void {
    this.clock.set(momentAt(day, time));
  }

  #desk(name: string): Desk {
    const desk = this.#desks.get(name);
    if (!desk) throw new Error(`Nobody works as ${name}`);
    return desk;
  }

  async #hireStaff(): Promise<Section[]> {
    const { username, password } = this.administrator;
    const almaz = new Desk(this.#url, this.administrator);
    // A System Administrator can do nothing without two-step sign-in. It is turned off at the end.
    const { secret } = await almaz.ask<{ secret: string }>('POST', '/two-step/setup');
    const totp = new TOTP({ secret: Secret.fromBase32(secret) });
    const code = totp.generate({ timestamp: this.clock.now().getTime() });
    await almaz.ask('PUT', '/two-step', { password, code });
    this.#desks.set('administrator', almaz);
    this.usernames.push({ username, role: 'system_administrator' });

    const { items: sections } = await almaz.ask<{ items: Section[] }>('GET', '/sections');
    for (const { name, role, count } of STAFF) {
      for (let number = 0; number < count; number++) {
        const section = role === 'section_head' ? sections[number] : undefined;
        const suffix = section?.name.toLowerCase() ?? (count > 1 ? `${number + 1}` : '');
        const desk = suffix ? `${name}-${suffix}` : name;
        const credentials = { username: `example-${desk}`, password };
        const { id } = await almaz.ask<{ id: string }>('POST', '/users', credentials);
        const grant = { role, ...(section && { sectionId: section.id }) };
        await almaz.ask('POST', `/users/${id}/grants`, grant);
        this.#desks.set(desk, new Desk(this.#url, credentials));
        this.usernames.push({ username: credentials.username, role });
      }
    }
    return sections;
  }

  /** Types everyone into the template and imports it, as the school will with its paper forms. */
  async #importPeople(size: number): Promise<Recorded[]> {
    const maker = new MadeUpPeople(this.#chance, this.clock.today());
    const made = Array.from({ length: size }, (_, number) => maker.next(number));
    const columns = ImportColumn.options;
    const file = await writeExcelFile([
      {
        sheet: english('import:template.people', {}),
        data: [
          columns.map((column) => ({ value: english(`import:columns.${column}.name`, {}) })),
          ...made.map(({ row }) =>
            columns.map((column) => (row[column] ? { value: row[column], format: '@' } : null)),
          ),
        ],
      },
    ]).toBuffer();
    const form = new FormData();
    form.append('file', new Blob([new Uint8Array(file)]), 'made-up-people.xlsx');
    const officer = this.#desk('records-1');
    const { id: batch } = await officer.ask<{ id: string }>('POST', '/import/batches', form);
    const rows = `/import/batches/${batch}/rows`;

    // Nobody here is anybody else, except for the guardians who are certainly the same.
    for (const { number, duplicates } of await this.#rows(officer, rows, 'duplicate')) {
      const questions = duplicates.filter(({ isSame }) => !isSame);
      const answers = questions.map(({ id }) => ({ id, answer: 'other' }));
      await officer.ask('PUT', `${rows}/${number}/decision`, { leaveOut: false, answers });
    }
    const { readyRows } = await officer.ask<{ readyRows: number[] }>(
      'GET',
      `/import/batches/${batch}`,
    );
    await officer.ask('POST', `/import/batches/${batch}/commits`, { rows: readyRows });
    const committed = await this.#rows(officer, rows, 'committed');
    if (committed.length !== size) {
      const [wrong] = await this.#rows(officer, rows, 'error');
      throw new Error(
        `Only ${committed.length} of ${size} people were made. ${JSON.stringify(wrong?.problems)}`,
      );
    }
    return committed.map((row) => ({
      // The first person is in the second row of the sheet.
      ...made[row.number - 2]!,
      id: row.committed!.personId,
      ...this.#habit(),
    }));
  }

  async #rows(officer: Desk, path: string, state: string): Promise<ImportedRow[]> {
    const items: ImportedRow[] = [];
    for (let page = 1; ; page++) {
      const answer = await officer.ask<{ items: ImportedRow[]; total: number }>(
        'GET',
        `${path}?page=${page}&state=${state}`,
      );
      items.push(...answer.items);
      if (answer.items.length === 0 || items.length >= answer.total) return items;
    }
  }

  /** Most come nearly always, some now and then, a few stop coming, and a few never come. */
  #habit(): Pick<Recorded, 'comes' | 'leavesIn'> {
    const share = this.#chance.next();
    if (share < 0.55) return { comes: 0.9, leavesIn: WEEKS };
    if (share < 0.86) return { comes: 0.55, leavesIn: WEEKS };
    if (share < 0.96) return { comes: 0.85, leavesIn: this.#chance.from(4, WEEKS - 4) };
    return { comes: 0, leavesIn: 0 };
  }

  /** Without this, an HR Head can record nothing. */
  async #linkHrHead(people: Recorded[]): Promise<void> {
    const adult = people.find(({ age, category }) => age > 30 && category === 'special_regular');
    const { items } = await this.#desk('administrator').ask<{
      items: { id: string; username: string }[];
    }>('GET', '/users');
    const head = items.find(({ username }) => username === 'example-hr-head');
    if (!adult || !head) throw new Error('There is nobody who could be the HR Head');
    await this.#desk('administrator').ask('PUT', `/users/${head.id}/person`, {
      personId: adult.id,
    });
  }

  async #planSessions(sections: Section[]): Promise<Program[]> {
    const officer = this.#desk('hr-1');
    const weeklyUntil = daysAfter(this.#firstSunday, 7 * (WEEKS + WEEKS_AHEAD) - 1);
    const plan = async (program: Omit<Program, 'id'>, days: { date: IsoDate; weekly: boolean }) => {
      const { id } = await officer.ask<{ id: string }>('POST', '/attendance/programs', {
        name: program.name,
        sectionIds: program.sections?.map((section) => section.id) ?? null,
      });
      await officer.ask('POST', '/attendance/sessions', {
        ...{ programId: id, date: days.date, time: program.time, location: 'Example hall' },
        ...(days.weekly && { weeklyUntil }),
      });
      return { ...program, id };
    };
    const programs: Program[] = [];
    for (const section of sections) {
      programs.push(
        await plan(
          { name: `Lesson of the ${section.name}`, time: '09:00', sections: [section], share: 1 },
          { date: this.#firstSunday, weekly: true },
        ),
      );
    }
    // Everyone is expected once in four weeks, and a few come to an evening that is open to all.
    const liturgy = await plan(
      { name: 'Sunday liturgy', time: '15:00', sections, share: 0.8 },
      { date: this.#firstSunday, weekly: false },
    );
    for (let week = 4; week < WEEKS + WEEKS_AHEAD; week += 4) {
      await officer.ask('POST', '/attendance/sessions', {
        ...{ programId: liturgy.id, date: daysAfter(this.#firstSunday, 7 * week) },
        ...{ time: '15:00', location: 'Example hall' },
      });
    }
    const evening = await plan(
      { name: 'Open evening', time: '18:00', sections: null, share: 0.03 },
      { date: this.#firstSunday, weekly: true },
    );
    return [...programs, liturgy, evening];
  }

  async #holdSessions(
    programs: Program[],
    people: Recorded[],
    sunday: IsoDate,
    week: number,
  ): Promise<number> {
    const codes = await this.app.get(CardCodes).forPrinting(people.map(({ id }) => id));
    const { items } = await this.#desk('hr-1').ask<{ items: PlannedSession[] }>(
      'GET',
      `/attendance/sessions?from=${sunday}&to=${sunday}`,
    );
    let checkIns = 0;
    for (const time of ['09:00', '15:00', '18:00']) {
      const now = programs.filter((program) => program.time === time);
      const start = momentAt(sunday, time);
      this.#minutesFrom(start, -40);
      const held = now.flatMap((program) => {
        const session = items.find((item) => item.program.id === program.id);
        return session ? [{ program, id: session.id }] : [];
      });
      if (held.length === 0) continue;
      const arrivals = new Map<number, { session: string; person: Recorded }[]>();
      for (const { program, id } of held) {
        await this.#desk('door-1').ask('POST', `/attendance/sessions/${id}/open`);
        for (const person of people) {
          if (!this.#comesTo(program, person, week)) continue;
          const minute = this.#chance.is(0.1)
            ? this.#chance.from(16, 40)
            : this.#chance.from(-30, 12);
          arrivals.set(minute, [...(arrivals.get(minute) ?? []), { session: id, person }]);
        }
      }
      for (const [minute, arriving] of [...arrivals].sort(([a], [b]) => a - b)) {
        this.#minutesFrom(start, minute);
        await inParallel(arriving, async ({ session, person }) => {
          const index = checkIns++;
          const door = this.#desk(`door-${1 + (index % 7)}`);
          const path = `/attendance/sessions/${session}`;
          if (index % 25 === 24) {
            const reason = index % 50 === 24 ? 'forgotten' : 'no_card';
            await door.ask('POST', `${path}/check-ins`, { personId: person.id, reason });
            return;
          }
          const text = codes.get(person.id)?.token;
          await door.ask('POST', `${path}/scans`, { text });
        });
      }
      this.#minutesFrom(start, 120);
      for (const { id } of held) {
        await this.#desk('door-1').ask('POST', `/attendance/sessions/${id}/close`);
      }
    }
    return checkIns;
  }

  #minutesFrom(start: Date, minutes: number): void {
    this.clock.set(new Date(start.getTime() + minutes * 60_000));
  }

  #comesTo({ sections, share }: Program, person: Recorded, week: number): boolean {
    if (person.status === 'terminated' || person.status === 'on_leave') return false;
    if (person.status === 'suspended') return false;
    const isTheirs =
      !sections ||
      sections.some(
        ({ minAge, maxAge }) => person.age >= minAge && person.age <= (maxAge ?? Infinity),
      );
    if (!isTheirs || week >= person.leavesIn) return false;
    // Few of those who are not expected come to a lesson.
    const isGuest = person.category === 'special_regular' || person.category === 'honorary';
    return this.#chance.is(person.comes * share * (isGuest ? 0.3 : 1));
  }

  /** What HR does on a Monday: decisions of the Council, corrections, and talks. */
  async #dayAtTheOffice(people: Recorded[], sunday: IsoDate, week: number): Promise<void> {
    const today = this.clock.today();
    const head = this.#desk('hr-head');
    const officer = this.#desk('hr-2');
    const active = people.filter(
      ({ category, status, age }) => category === 'regular' && status === 'active' && age > 24,
    );
    const person = active[week * 3 + 1];
    if (person && week % 2 === 1) {
      const endsOn = daysAfter(today, 60);
      await head.ask('POST', `/people/${person.id}/decisions`, {
        ...{ kind: 'status', status: 'on_leave', startsOn: today, endsOn },
      });
      person.status = 'on_leave';
    }
    const leaving = active[week * 3 + 2];
    if (leaving && week % 4 === 2) {
      const { lists } = await head.ask<{ lists: { termination_reasons: ListItem[] } }>(
        'GET',
        '/lists',
      );
      const reason = lists.termination_reasons.find(({ code }) => code === 'withdrawal')!;
      await head.ask('POST', `/people/${leaving.id}/decisions`, {
        ...{ kind: 'status', status: 'terminated', startsOn: today },
        ...{ terminationReasonId: reason.id, reason: 'A made-up reason' },
      });
      leaving.status = 'terminated';
    }

    const { items } = await officer.ask<{ items: PlannedSession[] }>(
      'GET',
      `/attendance/sessions?from=${sunday}&to=${sunday}`,
    );
    const { items: expected } = await officer.ask<SessionPeople>(
      'GET',
      `/attendance/sessions/${items[0]!.id}/people`,
    );
    const absent = expected.filter(({ record }) => record?.status === 'absent').slice(0, 2);
    for (const { person: missed } of absent) {
      await officer.ask('POST', `/attendance/sessions/${items[0]!.id}/corrections`, {
        ...{ personId: missed.id, status: 'present', reason: 'Signed the made-up paper list' },
      });
    }

    for (const member of active.slice(week * 10, week * 10 + 10)) {
      const path = `/people/${member.id}/spiritual-details`;
      const { version } = await officer.ask<{ version: number }>('GET', path);
      const changes = { confessorFather: 'Father Example' };
      await officer.ask('PATCH', path, { version, reason: null, changes });
    }
  }

  /** Corrects some details so that two people look like one, for whoever looks for duplicates. */
  async #resembleOthers(people: Recorded[]): Promise<void> {
    const officer = this.#desk('records-2');
    const adults = people.filter(({ age, status }) => age > 24 && status !== 'terminated');
    const known = adults.filter(({ row }) => row.givenName! in SPELLINGS).slice(0, 8);
    const others = adults.filter((person) => !known.includes(person)).reverse();
    for (const [index, person] of known.entries()) {
      const other = others[index];
      if (!other) return;
      const detailsOf = ({ id }: Recorded) =>
        officer.ask<{ version: number; details: object }>('GET', `/people/${id}/details`);
      const { details } = await detailsOf(person);
      const { birthDate } = details as { birthDate: object };
      const { version } = await detailsOf(other);
      await officer.ask('PATCH', `/people/${other.id}/details`, {
        ...{ version, reason: 'A made-up correction', ageConfirmed: true },
        changes: {
          givenName: SPELLINGS[person.row.givenName!],
          ...{ fatherName: person.row.fatherName, birthDate },
        },
      });
    }
  }
}

interface Program {
  id: string;
  name: string;
  time: string;
  /** Null if it is open to everyone. */
  sections: Section[] | null;
  /** How many of those come who come to the school that week. */
  share: number;
}
interface PlannedSession {
  id: string;
  program: { id: string };
}
interface ImportedRow {
  number: number;
  problems: unknown[];
  duplicates: { id: string; isSame: boolean }[];
  committed: { personId: string } | null;
}

/** Works on all of them, some at the same time. */
async function inParallel<T>(items: readonly T[], work: (item: T) => Promise<void>): Promise<void> {
  let next = 0;
  const worker = async () => {
    while (next < items.length) {
      await work(items[next++]!);
    }
  };
  await Promise.all(Array.from({ length: AT_ONCE }, worker));
}
