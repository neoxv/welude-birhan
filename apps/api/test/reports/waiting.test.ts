import { setTimeout } from 'node:timers/promises';
import pg from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'vitest';
import { auditEntries, untilWaiting } from '../support/audit.ts';
import type { TestClient } from '../support/client.ts';
import { CHILD_FORM, registerMember } from '../support/membership.ts';
import { HANA } from '../support/people.ts';
import { save } from '../support/reports.ts';
import { JUNIORS } from '../support/settings.ts';
import { startTestSystem, type TestSystem } from '../support/system.ts';
import { CHILDREN, createUser, type GrantDetails, signInWith } from '../support/users.ts';

/** Two files are made at once. Hana is in the register. */
let system: TestSystem;
let administrator: TestClient;
let others: TestClient[];
beforeAll(async () => {
  system = await startTestSystem();
  administrator = await system.signInAsAdministrator();
  const officer = () => signInWith(system, { role: 'hr_officer' });
  others = [await officer(), await officer()];
  await registerMember(others[0]!, HANA, CHILD_FORM);
});
afterAll(() => system.stop());

let since: number;
beforeEach(async () => {
  since = (await auditEntries(system)).length;
});
/** The entries about reports since the test began. */
const logged = async () =>
  (await auditEntries(system)).slice(since).filter(({ action }) => action.startsWith('reports.'));

const isOfLeaver = ({ actor_username }: { actor_username: string | null }) =>
  actor_username!.startsWith('leaver');

const LIST = { format: 'csv' };
const listAsFile = (browser: TestClient) => save(browser, 'members/list', LIST);

/**
 * Keeps every file that is being made from reading the people until `meanwhile` is over. `begun`
 * waits until so many files are held up like this.
 */
async function whileFilesAreMade<T>(
  meanwhile: (begun: (count: number) => Promise<void>) => Promise<T>,
): Promise<T> {
  const owner = new pg.Client({ connectionString: system.database.ownerUrl });
  await owner.connect();
  try {
    await owner.query('BEGIN; LOCK TABLE people.person IN ACCESS EXCLUSIVE MODE');
    return await meanwhile((count) => untilWaiting(owner, count));
  } finally {
    await owner.query('COMMIT');
    await owner.end();
  }
}
/** Long enough for a request to arrive and wait for its turn. */
const arrive = () => setTimeout(150);

describe('someone who loses access while a file is on its way', () => {
  let grants: { id: string; role: string; sectionId: string | null }[];
  let account: string;
  let browser: TestClient;
  const as = async (...wanted: GrantDetails[]) => {
    const name = `leaver-${crypto.randomUUID().slice(0, 8)}`;
    const { id, credentials } = await createUser(administrator, name, wanted);
    account = id;
    browser = await system.signIn(credentials);
    grants = (await browser.get('/api/session')).body.user.grants;
  };
  const withdraw = async (index: number) => {
    const path = `/api/users/${account}/grants/${grants[index]!.id}`;
    expect((await administrator.delete(path)).status).toBe(204);
  };

  /** Asks for a file, takes access away while it waits or is being made, and gives the answer. */
  async function losing(
    when: 'waiting' | 'being made',
    lose: () => Promise<unknown>,
    ask: () => ReturnType<typeof save> = () => listAsFile(browser),
  ) {
    const { answer, before } = await whileFilesAreMade(async (begun) => {
      const before = when === 'waiting' ? others.map(listAsFile) : [];
      if (when === 'waiting') await begun(2);
      const asked = ask();
      await (when === 'waiting' ? arrive() : begun(1));
      await lose();
      // In an object, because a promise would be waited for here.
      return { answer: asked, before };
    });
    for (const { status } of await Promise.all(before)) expect(status).toBe(200);
    const { status, body } = await answer;
    return [status, body.code];
  }

  // Removing a role ends the sessions of the user, as deactivating the account does.
  test.each(['waiting', 'being made'] as const)('gets nothing if it is %s', async (when) => {
    const lose = [
      () => withdraw(0),
      () => administrator.patch(`/api/users/${account}`, { active: false }),
      () => browser.delete('/api/session'),
    ];
    for (const how of lose) {
      await as({ role: 'hr_officer' });
      expect(await losing(when, how)).toEqual([401, 'identity.not_signed_in']);
    }
    expect((await logged()).filter(isOfLeaver)).toEqual([]);
  });

  test('gets nothing of a role that ended at midnight, also in what is only counted', async () => {
    const midnight = '2026-12-20T21:00:00Z';
    const today = '2026-12-20';
    const ask = () => save(browser, 'members/summary', { format: 'xlsx', day: today });
    const end = () => Promise.resolve(system.clock.set(midnight));
    for (const kept of [[], [{ role: 'section_head', sectionId: JUNIORS }]] as GrantDetails[][]) {
      for (const when of ['waiting', 'being made'] as const) {
        system.clock.set('2026-12-20T09:00:00Z');
        await as({ role: 'section_head', sectionId: CHILDREN, endsOn: today }, ...kept);
        expect(await losing(when, end, ask)).toEqual([403, 'app.no_access']);
        expect((await ask()).status).toBe(kept.length > 0 ? 200 : 403);
      }
    }
    system.clock.set('2026-12-20T09:00:00Z');
    // Only what was asked for again was given out.
    expect((await logged()).filter(isOfLeaver)).toHaveLength(2);
  });

  test('gets the file if another role began at midnight and none ended', async () => {
    await as(
      { role: 'section_head', sectionId: CHILDREN },
      { role: 'section_head', sectionId: JUNIORS, startsOn: '2026-12-21' },
    );
    const begin = () => Promise.resolve(system.clock.set('2026-12-20T21:00:00Z'));
    expect(await losing('waiting', begin)).toEqual([200, undefined]);
    system.clock.set('2026-12-20T09:00:00Z');
  });
});
