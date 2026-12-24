import { expect } from 'vitest';
import { auditEntries } from '../support/audit.ts';
import { codeAt } from '../support/authenticator.ts';
import { runCommand } from '../support/run-command.ts';
import { ADMINISTRATOR, TRIAL_KEY } from '../support/system.ts';
import { test } from '../support/test.ts';
import { createUser } from '../support/users.ts';

const RESTORED = { ...ADMINISTRATOR, password: 'a-better-passphrase' };

test('whoever runs the server lets the only System Administrator back in', async ({ system }) => {
  system.protectAccounts();
  // The command is a process of its own, which runs at the real time.
  system.clock.set(new Date().toISOString());
  const before = await system.signIn(ADMINISTRATOR);
  const { secret } = (await before.post('/api/two-step/setup')).body;
  const code = codeAt(secret, system.clock.now());
  await before.put('/api/two-step', { password: ADMINISTRATOR.password, code });
  // The phone and the recovery codes are gone, the password is forgotten and the account locked.
  for (let count = 0; count < 5; count++) {
    await system.client().post('/api/session', { ...ADMINISTRATOR, password: 'forgotten' });
  }

  const { exitCode, output } = await runCommand('restore-access', system.database, RESTORED);

  expect(output).toContain('almaz');
  expect(output).not.toContain('trial key');
  expect(exitCode).toBe(0);
  expect((await before.get('/api/session')).status).toBe(401);
  const almaz = await system.signIn(RESTORED);
  expect((await almaz.get('/api/session')).body.mustSetUpTwoStep).toBe(true);
  const log = await auditEntries(system);
  expect(log.slice(-4)).toMatchObject([
    { action: 'identity.password_reset', actor_id: null },
    { action: 'identity.account_unlocked', actor_id: null },
    { action: 'identity.two_step_reset', actor_id: null },
    { action: 'identity.signed_in' },
  ]);
});

test('it works and warns when the key is the trial key, and not the one before', async ({
  system,
}) => {
  system.clock.set(new Date().toISOString());
  const before = await system.signIn(ADMINISTRATOR);
  const { secret } = (await before.post('/api/two-step/setup')).body;
  const code = codeAt(secret, system.clock.now());
  await before.put('/api/two-step', { password: ADMINISTRATOR.password, code });

  const { exitCode, output } = await runCommand('restore-access', system.database, RESTORED, {
    encryptionKey: TRIAL_KEY,
  });

  expect(exitCode).toBe(0);
  expect(output).toContain('ENCRYPTION_KEY is the public trial key');
  await system.signIn(RESTORED);
});

// Starts three processes, one after the other, which takes long on a slow machine.
test(
  'the command helps nobody who could ask a System Administrator',
  { timeout: 60_000 },
  async ({ system }) => {
    system.clock.set(new Date().toISOString());
    const almaz = await system.signInAsAdministrator();
    const { id, credentials } = await createUser(almaz, 'bekele', [{ role: 'auditor' }]);
    const former = await createUser(almaz, 'chaltu', [{ role: 'system_administrator' }]);
    await almaz.patch(`/api/users/${former.id}`, { active: false });

    for (const username of ['bekele', 'chaltu', 'nobody']) {
      const { exitCode, output } = await runCommand('restore-access', system.database, {
        username,
        password: RESTORED.password,
      });
      expect(exitCode).toBe(1);
      expect(output).toContain('not an active System Administrator');
    }

    expect((await almaz.get(`/api/users/${id}`)).status).toBe(200);
    await system.signIn(credentials);
  },
);

test('the command refuses a weak password and changes nothing', async ({ system }) => {
  const { exitCode, output } = await runCommand('restore-access', system.database, {
    ...ADMINISTRATOR,
    password: 'short',
  });

  expect(exitCode).toBe(1);
  expect(output).toContain('at least 12 characters');
  await system.signIn(ADMINISTRATOR);
});
