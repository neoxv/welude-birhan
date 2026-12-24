import { afterAll, beforeAll, expect, test } from 'vitest';
import { LISTS_BY_ROLE } from '../support/follow-up.ts';
import { queryAsOwner } from '../support/postgres.ts';
import { startTestSystem, type TestSystem } from '../support/system.ts';
import { CHILDREN, signInWith } from '../support/users.ts';

/**
 * A whole school just after its papers were imported, which is when the lists are the longest: 5,000
 * people of 4 to 28 years, all in the Children Section. Every fifth birth date is approximate. Half
 * of the people are Children on record, each with a Form whose old date nobody has checked yet, and
 * one in ten is a transfer-in whose Probation is long over.
 */
const SIZE = 5_000;
const TARGET_MS = 1_000;

let system: TestSystem;
beforeAll(async () => {
  system = await startTestSystem();
  await queryAsOwner(
    system.database,
    `INSERT INTO people.person
       (id, given_name, father_name, grandfather_name, gender, birth_date, birth_date_precision, phones, skill_ids, learner_from, registered_at)
     SELECT gen_random_uuid(), 'Person' || translate(n::text, '0123456789', 'abcdefghij'), 'Example', 'Example', 'female',
       CASE WHEN n % 5 = 0 THEN make_date(1998 + n % 25, 3, 10) ELSE date '1998-01-01' + n * 9000 / ${SIZE} END,
       CASE WHEN n % 5 = 0 THEN 'year' ELSE 'day' END, '{}', '{}', '2012-01-01', now()
     FROM generate_series(1, ${SIZE}) n;
     INSERT INTO people.section_period (id, person_id, section_id, starts_on)
     SELECT gen_random_uuid(), id, '${CHILDREN}', '2012-01-01' FROM people.person;
     INSERT INTO membership.membership (id, person_id, joined_on, member_number)
     SELECT gen_random_uuid(), id, '2012-01-01', 'C04' || lpad(n::text, 4, '0')
     FROM (SELECT id, row_number() OVER (ORDER BY given_name) AS n FROM people.person) WHERE n % 10 < 6;
     INSERT INTO membership.category_period (id, membership_id, category, starts_on)
     SELECT gen_random_uuid(), id, CASE WHEN member_number LIKE '%5' THEN 'candidate' ELSE 'child' END, '2012-01-01'
     FROM membership.membership;
     INSERT INTO membership.status_period (id, membership_id, status, starts_on, probation_ends_on)
     SELECT gen_random_uuid(), id, CASE WHEN member_number LIKE '%5' THEN 'probation' ELSE 'active' END, '2012-01-01',
       CASE WHEN member_number LIKE '%5' THEN date '2012-03-31' END
     FROM membership.membership;
     INSERT INTO membership.form (id, membership_id, type, filed_on, recorded_at, is_date_to_check)
     SELECT gen_random_uuid(), id, 'child', '2012-01-01', now(), true
     FROM membership.membership WHERE member_number NOT LIKE '%5';
     ANALYZE;`,
  );
});
afterAll(() => system.stop());

test('every list comes quickly, however long it is', async () => {
  for (const { list, role } of LISTS_BY_ROLE) {
    const officer = await signInWith(system, { role });
    for (const page of [1, 1, 2]) {
      const started = performance.now();
      const { status, body } = await officer.get(`/api/follow-up/${list}?page=${page}`);
      const took = performance.now() - started;
      expect(status).toBe(200);
      expect(body.items).toHaveLength(50);
      console.info(`${list}, page ${page} of ${body.total} people, took ${Math.round(took)} ms`);
      expect(took).toBeLessThan(TARGET_MS);
    }
  }
});

test('the daily job catches up with all of them in one run', async () => {
  const started = performance.now();
  await system.runDailyJobs();
  console.info(`The job took ${Math.round(performance.now() - started)} ms`);

  const [left] = (await queryAsOwner(
    system.database,
    `SELECT count(*) FILTER (WHERE category = 'candidate' AND starts_on > '2012-01-01')::int AS changed,
       count(*) FILTER (WHERE category = 'child' AND ends_on IS NULL AND birth_date < '2008-12-01'
         AND birth_date_precision = 'day')::int AS missed
     FROM membership.category_period p JOIN membership.membership m ON m.id = p.membership_id
     JOIN people.person ON person.id = m.person_id`,
  )) as { changed: number; missed: number }[];
  expect(left!.changed).toBeGreaterThan(500);
  expect(left!.missed).toBe(0);
  // Over a thousand changes, which take a while when other tests keep the computer busy.
}, 120_000);
