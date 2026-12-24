import { afterAll, beforeAll, expect, test } from 'vitest';
import { queryAsOwner } from '../support/postgres.ts';
import { startTestSystem, type TestSystem } from '../support/system.ts';
import { CHILDREN, signInWith } from '../support/users.ts';

/** The register of a school with many people, half of them Members. */
const SIZE = 5_000;
const TARGET_MS = 1_000;

let system: TestSystem;
beforeAll(async () => {
  system = await startTestSystem();
  await queryAsOwner(
    system.database,
    `INSERT INTO people.person
       (id, given_name, father_name, grandfather_name, gender, birth_date, birth_date_precision, phones, skill_ids, learner_from, registered_at)
     SELECT gen_random_uuid(), 'Person' || translate(n::text, '0123456789', 'abcdefghij'), 'Example', 'Example', 'female', '2016-01-01', 'day', '{}', '{}', '2026-01-01', now()
     FROM generate_series(1, ${SIZE}) n;
     INSERT INTO people.section_period (id, person_id, section_id, starts_on)
     SELECT gen_random_uuid(), id, '${CHILDREN}', '2026-01-01' FROM people.person;
     INSERT INTO membership.membership (id, person_id, joined_on, member_number)
     SELECT gen_random_uuid(), id, '2026-01-01', 'C18' || lpad(n::text, 4, '0')
     FROM (SELECT id, row_number() OVER (ORDER BY id) AS n FROM people.person) WHERE n % 2 = 0;
     INSERT INTO membership.category_period (id, membership_id, category, starts_on)
     SELECT gen_random_uuid(), id, 'child', '2026-01-01' FROM membership.membership;
     INSERT INTO membership.status_period (id, membership_id, status, starts_on)
     SELECT gen_random_uuid(), id, 'active', '2026-01-01' FROM membership.membership;
     ANALYZE;`,
  );
});
afterAll(() => system.stop());

test('a page with the standing of each person comes quickly', async () => {
  const officer = await signInWith(system, { role: 'records_officer' });
  for (const page of [1, 1, 50]) {
    const started = performance.now();
    const { status, body } = await officer.get(`/api/people?page=${page}`);
    const took = performance.now() - started;
    expect(status).toBe(200);
    expect(body.total).toBe(SIZE);
    expect(body.items.some((item: { status: string | null }) => item.status === 'active')).toBe(
      true,
    );
    console.info(`Page ${page} took ${Math.round(took)} ms`);
    expect(took).toBeLessThan(TARGET_MS);
  }
});
