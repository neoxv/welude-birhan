import { test as base, expect } from 'vitest';
import { runCommand } from '../support/run-command.ts';
import { ADMINISTRATOR, startTestSystem, type TestSystem, TRIAL_KEY } from '../support/system.ts';

const test = base.extend<{ system: TestSystem }>({
  // eslint-disable-next-line no-empty-pattern
  system: async ({}, use) => {
    const system = await startTestSystem({ administrator: false });
    await use(system);
    await system.stop();
  },
});

test('the setup command creates a System Administrator who can sign in', async ({ system }) => {
  // The command is a process of its own, which runs at the real time.
  system.clock.set(new Date().toISOString());

  const { exitCode, output } = await runCommand('setup', system.database, ADMINISTRATOR);

  expect(output).toContain('almaz');
  expect(exitCode).toBe(0);
  const browser = await system.signIn(ADMINISTRATOR);
  expect((await browser.get('/api/session')).body.user.roles).toEqual(['system_administrator']);
});

test('the setup command refuses to run again', async ({ system }) => {
  await runCommand('setup', system.database, ADMINISTRATOR);
  const second = { username: 'bekele', password: 'another-passphrase' };

  const { exitCode, output } = await runCommand('setup', system.database, second, {
    encryptionKey: TRIAL_KEY,
  });

  expect(exitCode).toBe(1);
  expect(output).toContain('already has a System Administrator');
  expect(output).toContain('ENCRYPTION_KEY is the public trial key');
  expect((await system.client().post('/api/session', second)).status).toBe(401);
});

test('two setup commands at the same moment create one System Administrator', async ({
  system,
}) => {
  const people = ['almaz', 'bekele', 'chaltu'].map((username) => ({
    username,
    password: 'made-up-passphrase',
  }));

  const results = await Promise.all(
    people.map((person) => runCommand('setup', system.database, person)),
  );

  expect(results.map(({ exitCode }) => exitCode).sort()).toEqual([0, 1, 1]);
});

test('the setup command explains a weak password or an unusable username', async ({ system }) => {
  const weak = await runCommand('setup', system.database, { username: 'almaz', password: 'short' });
  const unusable = await runCommand('setup', system.database, {
    ...ADMINISTRATOR,
    username: 'a b',
  });

  expect(weak.exitCode).toBe(1);
  expect(weak.output).toContain('at least 12 characters');
  expect(unusable.exitCode).toBe(1);
  expect(unusable.output).toContain('3 to 50');
});
