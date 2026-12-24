import { setTimeout } from 'node:timers/promises';
import { setFlagsFromString } from 'node:v8';
import { runInNewContext } from 'node:vm';
import { afterAll, beforeAll, expect, test } from 'vitest';
import { auditEntries } from '../support/audit.ts';
import type { TestClient } from '../support/client.ts';
import { queryAsOwner } from '../support/postgres.ts';
import { counts, readCsv, readPages, readWorkbook, saved, summary } from '../support/reports.ts';
import { ADULTS, INTERMEDIATES, JUNIORS } from '../support/settings.ts';
import { startTestSystem, type TestSystem } from '../support/system.ts';
import { CHILDREN, signInWith, YOUTH } from '../support/users.ts';

/** A school as large as the system is designed for, all of it in one report. */
const SIZE = 5_000;
/** The limit that the spec sets. */
const TARGET_MS = 10_000;
/** What the scanner at the door may wait for an answer. */
const SCAN_TARGET_MS = 1_000;
/**
 * What many reports may hold at once. A PDF of everyone holds some 100 MB while it is made, so eight
 * together would hold more than this if they were not made two by two.
 */
const MEMORY_TARGET_MB = 400;

let system: TestSystem;
let officer: TestClient;
beforeAll(async () => {
  system = await startTestSystem();
  officer = await signInWith(system, { role: 'hr_officer' });
  const sections = [CHILDREN, JUNIORS, INTERMEDIATES, YOUTH, ADULTS].map((id) => `'${id}'`).join();
  const name = (step: number) =>
    `initcap(translate(((n * ${step} + 104729) % 900000 + 100000)::text, '0123456789', 'aeioubdgkl'))`;
  await queryAsOwner(
    system.database,
    `CREATE TEMP TABLE one AS SELECT n, gen_random_uuid() AS id FROM generate_series(1, ${SIZE}) n;
     INSERT INTO people.person
       (id, given_name, father_name, grandfather_name, gender, birth_date, birth_date_precision, phones, skill_ids, learner_from, registered_at)
     SELECT id, ${name(7919)}, ${name(104651)} || CASE n % 10 WHEN 0 THEN ' Woldegebrielhailemariam' ELSE '' END, 'G/Selassie',
       CASE n % 2 WHEN 0 THEN 'female' ELSE 'male' END,
       '1960-01-01'::date + n * 4, CASE n % 3 WHEN 0 THEN 'year' ELSE 'day' END,
       ARRAY['+2519' || lpad((n * 7919 % 100000000)::text, 8, '0')], '{}', '2026-01-01', now()
     FROM one;
     INSERT INTO people.section_period (id, person_id, section_id, starts_on)
     SELECT gen_random_uuid(), id, (ARRAY[${sections}]::uuid[])[1 + n % 5], '2026-01-01' FROM one;
     INSERT INTO membership.membership (id, person_id, joined_on, member_number)
     SELECT gen_random_uuid(), id, '2026-01-01', 'C18' || lpad(n::text, 4, '0') FROM one WHERE n % 4 <> 0;
     INSERT INTO membership.category_period (id, membership_id, category, starts_on)
     SELECT gen_random_uuid(), id, 'regular', '2026-01-01' FROM membership.membership;
     INSERT INTO membership.status_period (id, membership_id, status, starts_on)
     SELECT gen_random_uuid(), id, 'active', '2026-01-01' FROM membership.membership;
     ANALYZE;`,
  );
  await officer.patch('/api/preferences', { language: 'am' });
});
afterAll(() => system.stop());

/** Works on something while others go on working, and gives how long both had to wait. */
async function meanwhile<T>(work: Promise<T>, look?: () => void) {
  const started = performance.now();
  let isDone = false as boolean;
  const working = work.finally(() => (isDone = true));
  let longestWait = 0;
  while (!isDone) {
    const asked = performance.now();
    expect((await officer.get('/api/session')).status).toBe(200);
    longestWait = Math.max(longestWait, performance.now() - asked);
    look?.();
    await setTimeout(10);
  }
  const result = await working;
  return { result, took: performance.now() - started, longestWait };
}

setFlagsFromString('--expose_gc');
const collectGarbage = runInNewContext('gc') as () => void;
/** What is held now, in MB. Without collecting first, it would mostly be what nobody needs. */
function held(): number {
  collectGarbage();
  const { heapUsed, external } = process.memoryUsage();
  return (heapUsed + external) / 2 ** 20;
}

const everything = (format: string, browser = officer) =>
  saved(browser, 'members/list', { format, withPersonalDetails: true });

test.each(['csv', 'xlsx', 'pdf'])(
  'the whole school as %s is made in time, while others are served',
  { timeout: 60_000 },
  async (format) => {
    const { result, took, longestWait } = await meanwhile(everything(format));
    console.info(
      `${format}: ${Math.round(took)} ms and ${Math.round(result.file.length / 1024)} KB. ` +
        `Others waited at most ${Math.round(longestWait)} ms`,
    );
    expect(took).toBeLessThan(TARGET_MS);
    expect(longestWait).toBeLessThan(SCAN_TARGET_MS);

    if (format === 'csv') expect(readCsv(result.file)).toHaveLength(SIZE + 1);
    if (format === 'xlsx') {
      expect((await readWorkbook(result.file))[0]!.rows).toHaveLength(SIZE + 1);
    }
    if (format === 'pdf') {
      const pages = await readPages(result.file);
      const headings = pages.map((page) => /\p{Script=Ethiopic}/u.test(page.slice(0, 40)));
      expect(headings.every(Boolean)).toBe(true);
      pages.forEach((page, index) =>
        expect(page).toMatch(new RegExp(`${index + 1} \\S*${pages.length}\\b`)),
      );
      expect(pages.join(' ').match(/\+251 \d\d \d{3} \d{4}/g)).toHaveLength(SIZE);
    }
  },
);

test(
  'several at once are made in time too, and hold only so much memory',
  { timeout: 60_000 },
  async () => {
    const formats = [...Array<string>(8).fill('pdf'), 'xlsx', 'csv'];
    // One user has one file made at a time, and may not ask for ten.
    const users = [officer];
    while (users.length < 3) {
      const another = await signInWith(system, { role: 'hr_officer' });
      await another.patch('/api/preferences', { language: 'am' });
      users.push(another);
    }
    const times: number[] = [];
    const before = held();
    let [most, lookedAt] = [0, 0];
    const started = performance.now();
    const { longestWait } = await meanwhile(
      Promise.all(
        formats.map(async (format, index) => {
          await everything(format, users[index % users.length]);
          times.push(performance.now() - started);
        }),
      ),
      () => {
        if (performance.now() - lookedAt < 300) return;
        most = Math.max(most, held() - before);
        lookedAt = performance.now();
      },
    );
    console.info(
      `Finished after ${times.map(Math.round).join(', ')} ms. Others waited at most ` +
        `${Math.round(longestWait)} ms. ${Math.round(most)} MB more was held`,
    );
    // The first two begin at once.
    expect(times[1]).toBeLessThan(TARGET_MS);
    expect(longestWait).toBeLessThan(SCAN_TARGET_MS);
    expect(most).toBeLessThan(MEMORY_TARGET_MB);
  },
);

test('the summary counts everyone, quickly', async () => {
  const started = performance.now();
  const counted = await summary(officer);
  const took = performance.now() - started;
  console.info(`The summary took ${Math.round(took)} ms`);
  expect(counts(counted.total)).toEqual([3_750, 0, 1_250]);
  expect(took).toBeLessThan(SCAN_TARGET_MS);
});

test('each child in it has an entry in the log', async () => {
  const before = (await auditEntries(system, 'people.child_details_viewed')).length;
  await everything('csv');
  const views = (await auditEntries(system, 'people.child_details_viewed')).slice(before);
  // Born after 12 December 2008 by the calendar, or in 2001 E.C. and later if only the year is known.
  expect(views.length).toBeGreaterThan(500);
  expect(new Set(views.map(({ person_id }) => person_id)).size).toBe(views.length);
});
