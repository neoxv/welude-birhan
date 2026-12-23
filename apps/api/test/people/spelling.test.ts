import { afterAll, beforeAll, expect, test } from 'vitest';
import type { TestClient } from '../support/client.ts';
import { ExampleDuplicatesModule } from '../support/example-duplicates.ts';
import { startTestSystem, type TestSystem } from '../support/system.ts';
import { signInWith } from '../support/users.ts';
import { DIFFERENT_NAMES, SAME_NAME } from './spellings.ts';

/** Which names are taken for one, asked for by the example import, which records nothing. */

let system: TestSystem;
let officer: TestClient;
beforeAll(async () => {
  system = await startTestSystem({ modules: [ExampleDuplicatesModule] });
  officer = await signInWith(system, { role: 'records_officer' });
});
afterAll(() => system.stop());

/** The names that a row with only another given name is taken to be the same person as. */
async function alike(names: string[]): Promise<Record<string, string[]>> {
  const rows = names.map((givenName) => ({
    givenName,
    fatherName: 'Tesfaye',
    grandfatherName: 'Bekele',
    phones: [],
  }));
  const { status, body } = await officer.post('/api/example-duplicates/check', { rows });
  expect(status).toBe(200);
  return Object.fromEntries(
    body.items.map(({ row, matches }: { row: number; matches: string[] }) => [
      names[row],
      matches.map((match) => names[Number(match.split(' ')[1])]).sort(),
    ]),
  );
}

test.each(SAME_NAME)('%s is found under other spellings', async (name, ...others) => {
  for (const other of others) {
    expect(await alike([name, other]), other).toEqual({ [other]: [name] });
    expect(await alike([other, name]), other).toEqual({ [name]: [other] });
  }
});

test.each(DIFFERENT_NAMES.map((names) => ({ names })))(
  '$names are different names',
  async ({ names }) => {
    expect(await alike(names)).toEqual({});
  },
);

test('the names in the list are different from each other', async () => {
  // Alone, Gebre Mariam and Mariam or Haile Selassie and Haile are other names too.
  expect(await alike(SAME_NAME.map(([name]) => name!))).toEqual({});
});
