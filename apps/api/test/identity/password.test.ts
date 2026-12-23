import { expect } from 'vitest';
import { auditEntries, whileChangesWait } from '../support/audit.ts';
import { ADMINISTRATOR } from '../support/system.ts';
import { test } from '../support/test.ts';
import { createUser } from '../support/users.ts';

const NEW = 'a-better-passphrase';

test('a System Administrator resets a password, which ends the sessions of that user', async ({
  system,
}) => {
  const almaz = await system.signInAsAdministrator();
  const { id, credentials } = await createUser(almaz, 'bekele');
  const bekele = await system.signIn(credentials);

  const reset = await almaz.put(`/api/users/${id}/password`, { password: NEW });

  expect(reset.status).toBe(204);
  expect((await bekele.get('/api/session')).status).toBe(401);
  expect((await system.client().post('/api/session', credentials)).status).toBe(401);
  const again = await system.client().post('/api/session', { ...credentials, password: NEW });
  expect(again.status).toBe(201);
});

test('resetting a password also unlocks the account', async ({ system }) => {
  const almaz = await system.signInAsAdministrator();
  const { id, credentials } = await createUser(almaz, 'bekele');
  for (let count = 0; count < 5; count++) {
    await system.client().post('/api/session', { ...credentials, password: 'forgotten' });
  }

  await almaz.put(`/api/users/${id}/password`, { password: NEW });

  const again = await system.client().post('/api/session', { ...credentials, password: NEW });
  expect(again.status).toBe(201);
  expect(await auditEntries(system, 'identity.account_unlocked')).toHaveLength(1);
});

test('a reset needs a good password and a user, and is not for your own account', async ({
  system,
}) => {
  const almaz = await system.signInAsAdministrator();
  const own = (await almaz.get('/api/session')).body.user.id;
  const { id } = await createUser(almaz, 'bekele');
  const nobody = '00000000-0000-4000-8000-000000000000';

  const weak = await almaz.put(`/api/users/${id}/password`, { password: 'short' });
  const unknown = await almaz.put(`/api/users/${nobody}/password`, { password: NEW });
  const unknownLock = await almaz.post(`/api/users/${nobody}/unlock`);
  // Otherwise an unattended computer would be enough to take over the account.
  const ownAccount = await almaz.put(`/api/users/${own}/password`, { password: NEW });

  expect(weak.status).toBe(400);
  expect(unknown.body.code).toBe('identity.user_not_found');
  expect(unknownLock.body.code).toBe('identity.user_not_found');
  expect(ownAccount.status).toBe(409);
  expect(ownAccount.body.code).toBe('identity.own_account');
  expect((await system.client().post('/api/session', ADMINISTRATOR)).status).toBe(201);
});

test('there is no way to reset a password without signing in', async ({ system }) => {
  const { body } = await system.client().get('/api/openapi.json');
  const withPassword = Object.keys(body.paths).filter((path) => path.includes('password'));

  expect(withPassword.sort()).toEqual(['/api/password', '/api/users/{id}/password']);
  const change = { currentPassword: ADMINISTRATOR.password, newPassword: NEW };
  expect((await system.client().put('/api/password', change)).status).toBe(401);
});

test('users change their own password, which ends their other sessions only', async ({
  system,
}) => {
  const almaz = await system.signInAsAdministrator();
  const { credentials } = await createUser(almaz, 'bekele', [{ role: 'auditor' }]);
  const computer = await system.signIn(credentials);
  const phone = await system.signIn(credentials);

  const changed = await computer.put('/api/password', {
    currentPassword: credentials.password,
    newPassword: NEW,
  });

  expect(changed.status).toBe(204);
  expect((await computer.get('/api/session')).status).toBe(200);
  expect((await phone.get('/api/session')).status).toBe(401);
  expect((await almaz.get('/api/session')).status).toBe(200);
  expect((await system.client().post('/api/session', credentials)).status).toBe(401);
  await system.signIn({ ...credentials, password: NEW });
});

test('changing a password takes the present one and a good new one', async ({ system }) => {
  const almaz = await system.signInAsAdministrator();
  const present = ADMINISTRATOR.password;

  const wrong = await almaz.put('/api/password', { currentPassword: 'guess', newPassword: NEW });
  const weak = await almaz.put('/api/password', { currentPassword: present, newPassword: 'short' });

  expect(wrong.status).toBe(400);
  expect(wrong.body.code).toBe('identity.wrong_password');
  expect(weak.status).toBe(400);
  expect(weak.body.fields).toEqual([{ path: 'newPassword', message: expect.any(String) }]);
  await system.signIn(ADMINISTRATOR);
});

test('guessing the present password at an unattended computer locks the account', async ({
  system,
}) => {
  const almaz = await system.signInAsAdministrator();
  const change = (currentPassword: string) =>
    almaz.put('/api/password', { currentPassword, newPassword: NEW });

  await Promise.all(Array.from({ length: 8 }, () => change('guess')));

  const right = await change(ADMINISTRATOR.password);
  expect(right.status).toBe(409);
  expect(right.body.code).toBe('identity.account_locked');
  expect((await system.client().post('/api/session', ADMINISTRATOR)).status).toBe(401);
});

test('no route lets an open session guess the password beyond the limit', async ({ system }) => {
  const almaz = await system.signInAsAdministrator();
  const { id } = (await almaz.get('/api/session')).body.user;
  await almaz.post('/api/two-step/setup');
  const guesses = [
    () => almaz.put('/api/password', { currentPassword: 'guess', newPassword: NEW }),
    () => almaz.put('/api/two-step', { password: 'guess', code: '123456' }),
    () => almaz.post('/api/two-step/recovery-codes', { password: 'guess' }),
    () => almaz.delete('/api/two-step', { password: 'guess' }),
  ];

  const answers = [];
  for (let round = 0; round < 3; round++) {
    for (const guess of guesses) answers.push((await guess()).body.code);
    const own = await almaz.post(`/api/users/${id}/unlock`);
    expect(own.status).toBe(409);
    expect(own.body.code).toBe('identity.own_account');
  }

  expect(answers.slice(0, 5)).toEqual(Array(5).fill('identity.wrong_password'));
  expect(answers.slice(5)).toEqual(Array(7).fill('identity.account_locked'));
});

test('a sign-in with the old password that meets a reset opens nothing', async ({ system }) => {
  const almaz = await system.signInAsAdministrator();
  const { id, credentials } = await createUser(almaz, 'bekele');
  const browser = system.client();

  await whileChangesWait(system, 2, (waiting) => [
    browser.post('/api/session', credentials),
    waiting(1).then(() => almaz.put(`/api/users/${id}/password`, { password: NEW })),
  ]);

  expect((await browser.get('/api/session')).status).toBe(401);
});

test('a sign-in with the old password that meets a change opens nothing', async ({ system }) => {
  const almaz = await system.signInAsAdministrator();
  const { credentials } = await createUser(almaz, 'bekele');
  const bekele = await system.signIn(credentials);
  const thief = system.client();

  const [, changed] = await whileChangesWait(system, 2, (waiting) => [
    thief.post('/api/session', credentials),
    waiting(1).then(() =>
      bekele.put('/api/password', { currentPassword: credentials.password, newPassword: NEW }),
    ),
  ]);

  expect(changed!.status).toBe(204);
  expect((await bekele.get('/api/session')).status).toBe(200);
  expect((await thief.get('/api/session')).status).toBe(401);
});

test('a change with the old password that meets a reset does not undo it', async ({ system }) => {
  const almaz = await system.signInAsAdministrator();
  const { id, credentials } = await createUser(almaz, 'bekele');
  const thief = await system.signIn(credentials);
  const change = { currentPassword: credentials.password, newPassword: 'passphrase-of-a-thief' };

  const [reset, changed] = await whileChangesWait(system, 2, (waiting) => [
    almaz.put(`/api/users/${id}/password`, { password: NEW }),
    waiting(1).then(() => thief.put('/api/password', change)),
  ]);

  expect(reset!.status).toBe(204);
  expect(changed!.status).toBe(400);
  await system.signIn({ ...credentials, password: NEW });
});

test('changes and resets of passwords are logged without the password', async ({ system }) => {
  const almaz = await system.signInAsAdministrator();
  const { id, credentials } = await createUser(almaz, 'bekele');
  const bekele = await system.signIn(credentials);
  await bekele.put('/api/password', { currentPassword: credentials.password, newPassword: NEW });
  await almaz.put(`/api/users/${id}/password`, { password: 'yet-another-passphrase' });

  const change = { record_id: id, changes: { password: { sensitive: true } } };
  expect(await auditEntries(system, 'identity.password_changed')).toMatchObject([
    { ...change, actor_username: 'bekele' },
  ]);
  expect(await auditEntries(system, 'identity.password_reset')).toMatchObject([
    { ...change, actor_username: 'almaz' },
  ]);
  const log = JSON.stringify(await auditEntries(system));
  for (const secret of [NEW, 'yet-another-passphrase']) expect(log).not.toContain(secret);
});
