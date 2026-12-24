import { afterAll, beforeAll, expect, test } from 'vitest';
import type { TestClient } from '../support/client.ts';
import { queryAsOwner } from '../support/postgres.ts';
import { search } from '../support/searching.ts';
import { startTestSystem, type TestSystem } from '../support/system.ts';
import { signInWith } from '../support/users.ts';
import { SAME_NAME } from './spellings.ts';

/** The usual spellings of names, each on record for someone, searched for by all the others. */

let system: TestSystem;
let officer: TestClient;
beforeAll(async () => {
  system = await startTestSystem();
  officer = await signInWith(system, { role: 'records_officer' });
  const names = [...new Set(SAME_NAME.flat())];
  await queryAsOwner(
    system.database,
    `INSERT INTO people.person
       (id, given_name, father_name, grandfather_name, phones, skill_ids, registered_at)
     SELECT gen_random_uuid(), name, 'Zzz', 'Zzz', '{}', '{}', now()
     FROM unnest('{${names.map((name) => `"${name.replaceAll("'", "''")}"`).join()}}'::text[]) name`,
  );
});
afterAll(() => system.stop());

/** Everyone found on all pages. */
async function foundBy(text: string): Promise<Set<string>> {
  const names = new Set<string>();
  for (let page = 1; ; page++) {
    const { items, total } = (await search(officer, { text, page })).body;
    for (const { givenName } of items) names.add(givenName);
    if (names.size >= total || items.length === 0) return names;
  }
}

test('each spelling of a name finds the others', async () => {
  const missed: string[] = [];
  for (const spellings of SAME_NAME) {
    for (const typed of spellings) {
      const found = await foundBy(typed);
      missed.push(
        ...spellings.filter((name) => !found.has(name)).map((name) => `${typed}: ${name}`),
      );
    }
  }
  expect(missed).toEqual([]);
});

test('so does nearly every beginning of three letters or more', async () => {
  let [tried, missed] = [0, 0];
  for (const spellings of SAME_NAME) {
    // The rest would only repeat this, for some thousand searches.
    const typed = spellings[1]!;
    for (let length = 3; length < typed.length; length++) {
      const beginning = typed.slice(0, length);
      if (!/[a-z]$/i.test(beginning)) continue;
      const found = await foundBy(beginning);
      tried += spellings.length;
      missed += spellings.filter((name) => !found.has(name)).length;
    }
  }
  console.info(`${missed} of ${tried} were missed`);
  expect(missed / tried).toBeLessThan(0.05);
});
