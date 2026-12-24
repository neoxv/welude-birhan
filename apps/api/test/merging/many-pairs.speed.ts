import { afterAll, beforeAll, expect, test } from 'vitest';
import { pairsFor } from '../support/merging.ts';
import { queryAsOwner } from '../support/postgres.ts';
import { startTestSystem, type TestSystem } from '../support/system.ts';
import { CHILDREN, signInWith } from '../support/users.ts';

/**
 * A school of 5,000 Members after an import, in which 500 people are on record twice, with the same phone. Every fifth
 * second record says that they were a Member two years earlier, so an HR Head has to decide.
 */
const SIZE = 5_000;
const PAIRS = 500;
const TARGET_MS = 1_000;

let system: TestSystem;
beforeAll(async () => {
  system = await startTestSystem();
  await queryAsOwner(
    system.database,
    `INSERT INTO people.person
       (id, given_name, father_name, grandfather_name, gender, birth_date, birth_date_precision, phones, skill_ids, learner_from, registered_at)
     SELECT gen_random_uuid(), initcap(translate(left(md5(n::text), 10), '0123456789', 'ghjklmnprs')), 'Example', 'Example', 'female',
       date '1970-01-01' + n, 'day', ARRAY['+2519' || lpad(n::text, 8, '0')], '{}', '2012-01-01', now()
     FROM (SELECT i % ${SIZE - PAIRS} AS n FROM generate_series(0, ${SIZE - 1}) i);
     INSERT INTO people.section_period (id, person_id, section_id, starts_on)
     SELECT gen_random_uuid(), id, '${CHILDREN}', '2012-01-01' FROM people.person;
     INSERT INTO membership.membership (id, person_id, joined_on, member_number)
     SELECT gen_random_uuid(), id, CASE WHEN n > ${SIZE - PAIRS} AND n % 5 = 0 THEN date '2010-01-01' ELSE '2012-01-01' END,
       'R04' || lpad(n::text, 4, '0')
     FROM (SELECT id, row_number() OVER (ORDER BY row_number, id) AS n
       FROM (SELECT id, row_number() OVER (PARTITION BY given_name ORDER BY id) FROM people.person));
     INSERT INTO membership.category_period (id, membership_id, category, starts_on)
     SELECT gen_random_uuid(), id, 'regular', joined_on FROM membership.membership;
     INSERT INTO membership.status_period (id, membership_id, status, starts_on)
     SELECT gen_random_uuid(), id, 'active', joined_on FROM membership.membership;
     ANALYZE;`,
  );
});
afterAll(() => system.stop());

test('the list of possible duplicates comes quickly after an import with many', async () => {
  const officer = await signInWith(system, { role: 'records_officer' });
  for (const round of [1, 2, 3]) {
    const started = performance.now();
    const pairs = await pairsFor(officer);
    const took = Math.round(performance.now() - started);
    console.info(`Round ${round}: ${pairs.length} pairs in ${took} ms`);
    expect(pairs).toHaveLength(PAIRS);
    expect(pairs.filter(({ needsHrHead }) => needsHrHead)).toHaveLength(PAIRS / 5);
    expect(took).toBeLessThan(TARGET_MS);
  }
});
