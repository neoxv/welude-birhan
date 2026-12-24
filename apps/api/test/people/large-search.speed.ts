import { afterAll, beforeAll, expect, test } from 'vitest';
import type { TestClient } from '../support/client.ts';
import { queryAsOwner } from '../support/postgres.ts';
import { search } from '../support/searching.ts';
import { ADULTS, INTERMEDIATES, JUNIORS } from '../support/settings.ts';
import { startTestSystem, type TestSystem } from '../support/system.ts';
import { CHILDREN, signInWith, YOUTH } from '../support/users.ts';

/**
 * Searches of a school with 5,000 people, by several users who each send the next search as soon as
 * the last is answered. To measure what the spec asks for:
 *
 *     SEARCH_USERS=20 SEARCH_ROUNDS=10 npm run test:speed -- large-search
 */
const SIZE = 5_000;
/** One in so many Members had two records that were joined. */
const JOINED_EVERY = 12;
const TARGET_MS = 1_000;
const USERS = Number(process.env.SEARCH_USERS ?? 5);
const ROUNDS = Number(process.env.SEARCH_ROUNDS ?? 1);

const GIVEN = [
  ...['Abebe', 'Abel', 'Almaz', 'Aster', 'Bekele', 'Berhanu', 'Biruk', 'Dawit', 'Desta', 'Elias'],
  ...['Elsabet', 'Emanuel', 'Eyerusalem', 'Fikirte', 'Gebremariam', 'Getachew', 'Girma', 'Haile'],
  ...['Hailemariam', 'Hana', 'Henok', 'Hiwot', 'Kidane', 'Kidist', 'Lemlem', 'Liya', 'Marta'],
  ...['Meron', 'Meseret', 'Mikael', 'Mulugeta', 'Natnael', 'Rahel', 'Ruth', 'Samuel', 'Sara'],
  ...['Selamawit', 'Solomon', 'Tadesse', 'Teklehaimanot', 'Tesfaye', 'Tewodros', 'Tigist'],
  ...['Tsion', 'Woldegiorgis', 'Yared', 'Yohannes', 'Yonas', 'Yosef', 'Zewdu'],
];
/** Ways in which names differ, so that there are some 600 of them and not 50. */
const ENDINGS = ['', '', '', '', 'a', 'e', 'u', 'it', 'esh', 'aw', 'ech', 'nesh'];

let system: TestSystem;
let lists: Record<string, { id: string }[]>;
beforeAll(async () => {
  system = await startTestSystem();
  const officer = await signInWith(system, { role: 'records_officer' });
  ({ lists } = (await officer.get('/api/lists')).body);
  const names = GIVEN.flatMap((name) => ENDINGS.map((ending) => name + ending));
  const items = (list: string) => `'{${lists[list]!.map(({ id }) => id).join()}}'::uuid[]`;
  const pick = (array: string, step: number) =>
    `(${array})[1 + (n * ${step}) % cardinality(${array})]`;
  const nameList = `'{${names.join()}}'::text[]`;
  const sections = `'{${[CHILDREN, JUNIORS, INTERMEDIATES, YOUTH, ADULTS].join()}}'::uuid[]`;
  await queryAsOwner(
    system.database,
    `CREATE TEMP TABLE one AS SELECT n, gen_random_uuid() AS id FROM generate_series(1, ${SIZE}) n;
     INSERT INTO people.person
       (id, given_name, father_name, grandfather_name, gender, birth_date, birth_date_precision, phones, education_level_id, occupation_id, employment_id, skill_ids, learner_from, registered_at)
     SELECT id, ${pick(nameList, 7)}, ${pick(nameList, 131)}, ${pick(nameList, 377)},
       CASE n % 2 WHEN 0 THEN 'female' ELSE 'male' END,
       '1960-01-01'::date + n * 4, CASE n % 3 WHEN 0 THEN 'year' ELSE 'day' END,
       CASE n % 4 WHEN 0 THEN '{}' ELSE ARRAY['+2519' || lpad((n * 7919 % 100000000)::text, 8, '0')] END,
       ${pick(items('education_levels'), 3)}, ${pick(items('occupations'), 5)}, ${pick(items('employment'), 1)},
       '{}', '2026-01-01', now()
     FROM one;
     INSERT INTO people.section_period (id, person_id, section_id, starts_on)
     SELECT gen_random_uuid(), id, ${pick(sections, 1)}, '2026-01-01' FROM one;
     INSERT INTO people.family_tie
       (id, person_id, relative_id, relationship_id, is_primary_guardian, added_at)
     SELECT gen_random_uuid(), child.id, adult.id, '${lists.relationships![0]!.id}', true, now()
     FROM one child JOIN one adult ON adult.n = child.n - 3000 WHERE child.n > 4000;
     INSERT INTO membership.membership (id, person_id, joined_on, member_number, old_paper_id)
     SELECT gen_random_uuid(), id, '2026-01-01', 'C18' || lpad(n::text, 4, '0'),
       CASE n % 5 WHEN 0 THEN 'WB/' || n END
     FROM one WHERE n % 4 <> 0;
     INSERT INTO membership.category_period (id, membership_id, category, starts_on)
     SELECT gen_random_uuid(), id, 'regular', '2026-01-01' FROM membership.membership;
     INSERT INTO membership.status_period (id, membership_id, status, starts_on)
     SELECT gen_random_uuid(), id, 'active', '2026-01-01' FROM membership.membership;
     CREATE TEMP TABLE joined AS
     SELECT other.id, other.person_id, kept.id AS kept_id, kept.person_id AS kept_person_id
     FROM (SELECT *, row_number() OVER (ORDER BY member_number) AS n FROM membership.membership) kept
     JOIN (SELECT *, row_number() OVER (ORDER BY member_number) AS n FROM membership.membership) other
       ON other.n = kept.n + 1
     WHERE kept.n % ${JOINED_EVERY} = 0;
     DELETE FROM membership.category_period WHERE membership_id IN (SELECT id FROM joined);
     DELETE FROM membership.status_period WHERE membership_id IN (SELECT id FROM joined);
     UPDATE membership.membership SET merged_into = kept_id, person_id = kept_person_id
     FROM joined WHERE joined.id = membership.id;
     UPDATE people.person_record SET merged_into = kept_person_id
     FROM joined WHERE joined.person_id = person_record.id;
     ANALYZE;`,
  );
});
afterAll(() => system.stop());

test(`${USERS} users who search at once are answered within a second`, async () => {
  const users: TestClient[] = [];
  for (let index = 0; index < USERS; index++) {
    users.push(
      await signInWith(
        system,
        [
          { role: 'records_officer' as const },
          { role: 'section_head' as const, sectionId: YOUTH },
          { role: 'hr_head' as const },
          { role: 'hr_officer' as const, sectionId: ADULTS },
        ][index % 4]!,
      ),
    );
  }
  const searches: [string, object][] = [
    ['everyone', {}],
    ['the last page', { page: 100 }],
    ['a given name', { text: 'Tewodros' }],
    ['another spelling', { text: 'tedros' }],
    ['a beginning', { text: 'ge' }],
    ['a part', { text: 'mariam' }],
    ['three names', { text: 'Hayle Mikael Girma' }],
    ['a joined name', { text: 'Gebre Mariam' }],
    ['nobody', { text: 'Xyzabc' }],
    ['a Member Number', { text: 'C18-0042' }],
    ['an old paper ID', { text: 'WB/40' }],
    ['a phone', { text: '0911 23' }],
    ['some digits', { text: '7919' }],
    ['age and gender', { minAge: 18, maxAge: 30, gender: 'female' }],
    ['incomplete', { profile: 'incomplete' }],
    ['a Section', { sectionId: YOUTH, status: 'active', category: 'regular' }],
    [
      'everything',
      {
        ...{ text: 'sara', kind: 'member', status: 'active', minAge: 10, maxAge: 60 },
        ...{ occupationId: lists.occupations![0]!.id, profile: 'incomplete' },
      },
    ],
  ];
  const took: { name: string; ms: number }[] = [];
  await Promise.all(
    users.map(async (user, at) => {
      for (let round = 0; round < ROUNDS; round++) {
        for (let index = 0; index < searches.length; index++) {
          // Everyone begins somewhere else, so that the searches are mixed.
          const [name, wanted] = searches[(index + at * 5) % searches.length]!;
          const started = performance.now();
          const { status } = await search(user, wanted);
          took.push({ name, ms: performance.now() - started });
          expect(status).toBe(200);
        }
      }
    }),
  );

  const percentile = (all: number[], share: number) =>
    Math.round(all.sort((a, b) => a - b)[Math.ceil(all.length * share) - 1]!);
  const all = took.map(({ ms }) => ms);
  console.info(
    `${took.length} searches by ${USERS} users: half within ${percentile(all, 0.5)} ms, ` +
      `95% within ${percentile(all, 0.95)} ms, the slowest ${percentile(all, 1)} ms`,
  );
  for (const [name] of searches) {
    const ofThis = took.filter((one) => one.name === name).map(({ ms }) => ms);
    console.info(`  ${name}: 95% within ${percentile(ofThis, 0.95)} ms`);
  }
  expect(percentile(all, 0.95)).toBeLessThan(TARGET_MS);
});

test('the search finds the right people among so many', async () => {
  const officer = await signInWith(system, { role: 'records_officer' });
  const { body } = await search(officer, { text: 'C180041' });
  expect(body.total).toBe(1);
  // The 12th and the 13th Member are one person, who is found by both numbers.
  const [kept, joined] = [
    (await search(officer, { text: 'C180015' })).body,
    (await search(officer, { text: 'C180017' })).body,
  ];
  expect(kept).toMatchObject({ total: 1, items: [{ memberNumber: 'C180015' }] });
  expect(joined).toEqual(kept);
  const named = (await search(officer, { text: 'tedros' })).body;
  expect(named.total).toBeGreaterThan(100);
  const { givenName, fatherName, grandfatherName } = named.items[0];
  expect([givenName, fatherName, grandfatherName]).toContain('Tewodros');
});
