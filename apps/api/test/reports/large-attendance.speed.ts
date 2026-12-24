import { setTimeout } from 'node:timers/promises';
import { afterAll, beforeAll, expect, test } from 'vitest';
import { closeSession, createProgram, openSession } from '../support/attendance.ts';
import { historyOf, peopleOf, sessionsOf, summaryOf } from '../support/attendance-reports.ts';
import type { TestClient } from '../support/client.ts';
import { queryAsOwner } from '../support/postgres.ts';
import { readCsv, saved } from '../support/reports.ts';
import { SECTIONS } from '../support/settings.ts';
import { startTestSystem, type TestSystem } from '../support/system.ts';
import { signInWith, YOUTH } from '../support/users.ts';

/**
 * 5,000 people and three years of Sundays, each with a lesson for every Section, a liturgy for all
 * Sections and an open evening: two million records.
 */
const PEOPLE = 5_000;
const WEEKS = 156;
const PERIOD = { from: '2023-12-24', to: '2026-12-20' };
/** The limits that the spec sets for a report, and for a scan at the door meanwhile. */
const REPORT_TARGET_MS = 10_000;
const SCAN_TARGET_MS = 1_000;
/** What a night may take that stores one month. The first one, which stores them all, has no limit. */
const NIGHT_TARGET_MS = 2_000;

let system: TestSystem;
let officer: TestClient;
let operator: TestClient;
let session: string;
let openEvening: string;
beforeAll(async () => {
  system = await startTestSystem();
  officer = await signInWith(system, { role: 'hr_officer' });
  operator = await signInWith(system, { role: 'attendance_operator' });
  for (const [index, section] of SECTIONS.entries()) {
    await createProgram(system, `Lesson ${index + 1}`, [section]);
  }
  await createProgram(system, 'Liturgy', [...SECTIONS]);
  openEvening = await createProgram(system, 'Open evening');
  const sections = SECTIONS.map((id) => `'${id}'`).join();
  const started = performance.now();
  await queryAsOwner(
    system.database,
    `INSERT INTO people.person
       (id, given_name, father_name, grandfather_name, gender, birth_date, birth_date_precision, phones, skill_ids, learner_from, registered_at)
     SELECT ('b0000000-0000-4000-8000-' || lpad(n::text, 12, '0'))::uuid,
       'Person' || translate(n::text, '0123456789', 'abcdefghij'), 'Example', 'Example', 'female', '2000-01-01', 'day', '{}', '{}', '2023-01-01', now()
     FROM generate_series(1, ${PEOPLE}) n;
     INSERT INTO people.section_period (id, person_id, section_id, starts_on)
     SELECT gen_random_uuid(), id, (ARRAY[${sections}]::uuid[])[1 + right(id::text, 12)::int % 5], '2023-01-01'
     FROM people.person;
     INSERT INTO cards.code (id, person_id, token_hash, encrypted_token, issued_at)
     SELECT gen_random_uuid(), id, sha256(('CARD' || right(id::text, 12)::int)::bytea), 'not printed here', now()
     FROM people.person;
     INSERT INTO attendance.session
       (id, program_id, starts_at, location, opened_at, closed_at, last_day_to_correct)
     SELECT gen_random_uuid(), id, start, 'Main hall', start, start + interval '3 hours',
       (start AT TIME ZONE 'Africa/Addis_Ababa')::date + 7
     FROM attendance.program, LATERAL (
       SELECT timestamptz '2026-12-20 05:00Z' - week * interval '7 days' AS start
       FROM generate_series(1, ${WEEKS}) week
     ) weeks;
     INSERT INTO attendance.record
       (id, session_id, person_id, status, recorded_at, recorded_by, recorded_by_username, method, is_expected, section_id)
     SELECT gen_random_uuid(), session_id, person_id, status, starts_at, gen_random_uuid(), 'operator',
       CASE WHEN status IN ('present', 'late') THEN 'card' END, section_ids IS NOT NULL, section_id
     FROM (
       SELECT session.id AS session_id, starts_at, section_ids, period.person_id, period.section_id,
         CASE WHEN random() < 0.6 THEN 'present' WHEN random() < 0.2 THEN 'late'
              WHEN section_ids IS NULL THEN NULL
              WHEN random() < 0.1 THEN 'excused' ELSE 'absent' END AS status
       FROM attendance.session JOIN attendance.program ON program.id = program_id
       JOIN people.section_period period ON section_ids IS NULL OR period.section_id = ANY(section_ids)
     ) all_records WHERE status IS NOT NULL;`,
  );
  await queryAsOwner(system.database, 'ANALYZE');
  console.info(`Filled in ${Math.round(performance.now() - started)} ms`);
  const tonight = await createProgram(system, 'Tonight', [...SECTIONS]);
  session = await openSession(officer, tonight, { time: '12:30' });
}, 300_000);
afterAll(() => system.stop());

let card = 0;
/** Works on something while cards are scanned at the door, and gives how long both took. */
async function whileScanning<T>(work: () => Promise<T>) {
  let isDone = false as boolean;
  const waits: number[] = [];
  const door = async () => {
    while (!isDone) {
      const asked = performance.now();
      const { body } = await operator.post(`/api/attendance/sessions/${session}/scans`, {
        text: `CARD${(card += 1)}`,
      });
      expect(body.outcome).toBe('checked_in');
      waits.push(performance.now() - asked);
      await setTimeout(50);
    }
  };
  const doors = Promise.all([door(), door(), door()]);
  const started = performance.now();
  const result = await work().finally(() => (isDone = true));
  const took = performance.now() - started;
  await doors;
  waits.sort((a, b) => a - b);
  return { result, took, wait: waits[Math.ceil(waits.length * 0.95) - 1]! };
}

const tell = (what: string, { took, wait }: { took: number; wait: number }) =>
  console.info(`${what}: ${Math.round(took)} ms. 95% of scans within ${Math.round(wait)} ms`);

const storedMonths = () =>
  queryAsOwner(system.database, 'SELECT first_day::text FROM attendance.school_month ORDER BY 1');

test(
  'the first night stores the months of three years, and everyone can work meanwhile',
  { timeout: 120_000 },
  async () => {
    const waits: number[] = [];
    const measured = await whileScanning(async () => {
      let isDone = false as boolean;
      const night = system.runDailyJobs().finally(() => (isDone = true));
      const office = async () => {
        for (let minute = 0; !isDone; minute += 1) {
          const [hours, minutes] = [10 + Math.floor(minute / 60), minute % 60];
          const time = `${hours}:${String(minutes).padStart(2, '0')}`;
          const asked = performance.now();
          const id = await openSession(officer, openEvening, { time });
          await closeSession(officer, id);
          waits.push(performance.now() - asked);
          await setTimeout(200);
        }
      };
      await Promise.all([night, office()]);
    });
    tell('the first night', measured);
    const longest = Math.max(...waits);
    console.info(
      `${waits.length} Sessions opened and closed, each within ${Math.round(longest)} ms`,
    );
    expect((await storedMonths()).length).toBeGreaterThan(30);
    expect(measured.wait).toBeLessThan(SCAN_TARGET_MS);
    expect(longest).toBeLessThan(SCAN_TARGET_MS);
  },
);

test('any other night stores one month and is quick', async () => {
  const before = await storedMonths();
  await queryAsOwner(
    system.database,
    `DELETE FROM attendance.school_month
     WHERE first_day = (SELECT max(first_day) FROM attendance.school_month)`,
  );
  expect(await storedMonths()).toHaveLength(before.length - 1);
  const measured = await whileScanning(() => system.runDailyJobs());
  tell('any other night', measured);
  expect(await storedMonths()).toEqual(before);
  expect(measured.took).toBeLessThan(NIGHT_TARGET_MS);
  expect(measured.wait).toBeLessThan(SCAN_TARGET_MS);
});

test(
  'every report on three years is ready in time, while cards are scanned',
  { timeout: 120_000 },
  async () => {
    const head = await signInWith(system, { role: 'section_head', sectionId: YOUTH });
    const reports = {
      summary: () => summaryOf(officer, PERIOD),
      sessions: () => sessionsOf(officer, PERIOD),
      people: () => peopleOf(officer, { ...PERIOD, order: 'rate' }),
      'who stays away': () => peopleOf(officer, { ...PERIOD, missedInARow: 4 }),
      'one month': () => peopleOf(officer, { from: '2026-11-10', to: '2026-12-09' }),
      'people of one Section': () => peopleOf(head, PERIOD),
      'summary of one Section': () => summaryOf(head, PERIOD),
      'the school': () => officer.get('/api/reports/school/attendance?year=2018'),
      'one person': () => historyOf(officer, 'b0000000-0000-4000-8000-000000000007', PERIOD),
    };
    for (const [name, ask] of Object.entries(reports)) {
      const measured = await whileScanning(ask as () => Promise<unknown>);
      tell(name, measured);
      expect(measured.took, name).toBeLessThan(REPORT_TARGET_MS);
      expect(measured.wait, name).toBeLessThan(SCAN_TARGET_MS);
    }
    expect((await peopleOf(officer, PERIOD)).total).toBe(PEOPLE);
  },
);

test.each(['csv', 'xlsx', 'pdf'])('5,000 people as %s', { timeout: 60_000 }, async (format) => {
  const measured = await whileScanning(() =>
    saved(officer, 'attendance/people', { ...PERIOD, format }),
  );
  tell(format, measured);
  expect(measured.took).toBeLessThan(REPORT_TARGET_MS);
  expect(measured.wait).toBeLessThan(SCAN_TARGET_MS);
  if (format === 'csv') expect(readCsv(measured.result.file)).toHaveLength(PEOPLE + 1);
});

test('ten reports at once keep nobody at the door waiting', { timeout: 120_000 }, async () => {
  const measured = await whileScanning(() =>
    Promise.all(Array.from({ length: 10 }, () => peopleOf(officer, PERIOD))),
  );
  tell('ten at once', measured);
  expect(measured.wait).toBeLessThan(SCAN_TARGET_MS);
});
