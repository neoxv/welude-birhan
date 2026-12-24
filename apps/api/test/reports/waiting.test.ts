import { setTimeout } from 'node:timers/promises';
import pg from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'vitest';
import { PERIOD, sessionsOf, summaryOf } from '../support/attendance-reports.ts';
import { auditEntries, untilWaiting } from '../support/audit.ts';
import type { TestClient } from '../support/client.ts';
import { CHILD_FORM, registerMember } from '../support/membership.ts';
import { HANA } from '../support/people.ts';
import { save } from '../support/reports.ts';
import { JUNIORS } from '../support/settings.ts';
import { startTestSystem, type TestSystem } from '../support/system.ts';
import { CHILDREN, createUser, type GrantDetails, signInWith } from '../support/users.ts';

/** Two files are made at once, unless a test says otherwise. Hana is in the register. */
let system: TestSystem;
let administrator: TestClient;
let others: TestClient[];
beforeAll(async () => {
  system = await startTestSystem();
  system.makeFilesAtOnce(2);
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

/** Asks for a list with a filter and a text. `leave` does what closing the page does. */
function askAndLeave(browser: TestClient) {
  const leaving = new AbortController();
  const asked = { ...LIST, search: { kind: 'member', status: 'active', text: 'Hana' } };
  const answer = browser
    .post('/api/reports/members/list/file', asked, leaving.signal)
    .then(({ status }) => status)
    .catch(() => 'left');
  return { answer, leave: () => leaving.abort() };
}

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

describe('someone who leaves before the file is ready', () => {
  /** What the log has instead of an export: that it was asked for, and that nobody got it. */
  const stopped = {
    action: 'reports.export_stopped',
    details: {
      ...{ report: 'member_list', format: 'csv', day: '2026-12-20' },
      ...{ kind: 'member', status: { sensitive: true }, searchedText: true },
    },
  };

  test('makes nobody wait for it, and it is not logged as exported', async () => {
    const leaver = await signInWith(system, { role: 'hr_officer' });
    const before = await whileFilesAreMade(async (begun) => {
      const files = others.map(listAsFile);
      await begun(2);
      const waiting = askAndLeave(leaver);
      await arrive();
      waiting.leave();
      expect(await waiting.answer).toBe('left');
      // It has left the line although no other file is ready.
      await expect.poll(logged).toMatchObject([stopped]);
      return { files };
    });
    for (const { status } of await Promise.all(before.files)) expect(status).toBe(200);
    const actions = (await logged()).map(({ action }) => action);
    expect(actions).toEqual([stopped.action, 'reports.exported', 'reports.exported']);
  });

  test.each(['csv', 'pdf'])('gets a %s that is being made no further', async (format) => {
    const leaver = await signInWith(system, { role: 'hr_officer' });
    await whileFilesAreMade(async (begun) => {
      const leaving = new AbortController();
      const asked = { format, withPersonalDetails: true };
      const answer = leaver
        .post('/api/reports/members/list/file', asked, leaving.signal)
        .catch(() => 'left');
      await begun(1);
      leaving.abort();
      expect(await answer).toBe('left');
      await arrive();
    });
    await expect.poll(logged).toMatchObject([{ action: stopped.action, details: { format } }]);
    // Hana is a child, and nobody has seen her details.
    const all = (await auditEntries(system)).slice(since);
    expect(all.map(({ action }) => action)).not.toContain('people.child_details_viewed');
    // The place is free again.
    expect((await listAsFile(leaver)).status).toBe(200);
  });
});

test('one user has one file made at a time, a few more waiting, and is told if it is too many', async () => {
  const [eager, other] = [await signInWith(system, { role: 'hr_officer' }), others[0]!];
  const tooMany = [429, 'reports.too_many_files'];
  const { files } = await whileFilesAreMade(async (begun) => {
    const files = [1, 2, 3].map(() => listAsFile(eager));
    const last = askAndLeave(eager);
    await begun(1);
    await arrive();
    const { status, body } = await listAsFile(eager);
    expect([status, body.code]).toEqual(tooMany);

    // Someone else does not wait behind them.
    files.push(listAsFile(other));
    await begun(2);
    // Whoever leaves makes room for another.
    last.leave();
    await expect.poll(logged).toHaveLength(1);
    files.push(listAsFile(eager));
    await arrive();
    expect((await listAsFile(eager)).status).toBe(429);
    return { files };
  });
  for (const { status } of await Promise.all(files)) expect(status).toBe(200);
  expect((await listAsFile(eager)).status).toBe(200);
});

test('on a small computer one file is made at a time, and each user has a turn', async () => {
  system.makeFilesAtOnce(1);
  const names: string[] = [];
  for (const browser of others) {
    names.push((await browser.get('/api/session')).body.user.username);
  }
  const { files } = await whileFilesAreMade(async (begun) => {
    const files = [1, 2, 3].map(() => listAsFile(others[0]!));
    await begun(1);
    await arrive();
    files.push(listAsFile(others[1]!));
    await arrive();
    return { files };
  });
  for (const { status } of await Promise.all(files)) expect(status).toBe(200);
  system.makeFilesAtOnce(2);
  const order = (await logged()).map(({ actor_username }) => names.indexOf(actor_username!));
  // The other one asked last, and does not wait for all three.
  expect(order).toEqual([0, 1, 0, 0]);
});

test('reports about attendance have the same line for files, and open on the page meanwhile', async () => {
  const eager = await signInWith(system, { role: 'hr_officer' });
  system.clock.set(`${PERIOD.to}T09:00:00Z`);
  const summaryAsFile = () => save(eager, 'attendance/summary', { ...PERIOD, format: 'xlsx' });
  const { files } = await whileFilesAreMade(async (begun) => {
    const files = [listAsFile(eager)];
    await begun(1);
    files.push(...[1, 2, 3].map(summaryAsFile));
    await arrive();
    const { status, body } = await summaryAsFile();
    expect([status, body.code]).toEqual([429, 'reports.too_many_files']);
    // The page asks for both at once.
    const [summary, sessions] = await Promise.all([summaryOf(eager), sessionsOf(eager)]);
    expect([summary.sessions, sessions.total]).toEqual([0, 0]);
    return { files };
  });
  for (const { status } of await Promise.all(files)) expect(status).toBe(200);
});
