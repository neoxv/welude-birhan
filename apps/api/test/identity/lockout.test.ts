import { expect } from 'vitest';
import { auditEntries, whileChangesWait } from '../support/audit.ts';
import { ADMINISTRATOR, type TestSystem } from '../support/system.ts';
import { test } from '../support/test.ts';
import { createUser, signInWith, YOUTH } from '../support/users.ts';

const attempt = (system: TestSystem, username: string, password = 'not-the-passphrase') =>
  system.client().post('/api/session', { username, password });

async function failFiveTimes(system: TestSystem, username: string) {
  for (let count = 0; count < 5; count++) await attempt(system, username);
}

test('five failed attempts lock an account until a System Administrator unlocks it', async ({
  system,
}) => {
  const almaz = await system.signInAsAdministrator();
  const { id, credentials } = await createUser(almaz, 'bekele');
  for (let count = 0; count < 4; count++) await attempt(system, 'bekele');
  expect((await almaz.get(`/api/users/${id}`)).body.locked).toBe(false);

  await attempt(system, 'bekele');

  expect((await almaz.get(`/api/users/${id}`)).body.locked).toBe(true);
  expect((await system.client().post('/api/session', credentials)).status).toBe(401);
  system.clock.advance({ days: 30 });
  expect((await system.client().post('/api/session', credentials)).status).toBe(401);

  const unlocked = await almaz.post(`/api/users/${id}/unlock`);
  expect(unlocked.status).toBe(200);
  expect(unlocked.body).toMatchObject({ id, locked: false });
  expect((await system.client().post('/api/session', credentials)).status).toBe(201);
});

test('the number of attempts is a setting, which applies at once', async ({ system }) => {
  const almaz = await system.signInAsAdministrator();
  const { id, credentials } = await createUser(almaz, 'bekele');
  const setLimit = (failedAttempts: number) =>
    almaz.patch('/api/settings/thresholds', { failedAttempts });
  const isLocked = async () => (await almaz.get(`/api/users/${id}`)).body.locked;

  await setLimit(7);
  await failFiveTimes(system, 'bekele');
  expect(await isLocked()).toBe(false);

  // Five attempts are already too many now, but only another failure locks the account.
  await setLimit(3);
  expect(await isLocked()).toBe(false);
  await attempt(system, 'bekele');
  expect(await isLocked()).toBe(true);
  expect((await system.client().post('/api/session', credentials)).status).toBe(401);
});

test('unlocking gives all five attempts again', async ({ system }) => {
  const almaz = await system.signInAsAdministrator();
  const { id, credentials } = await createUser(almaz, 'bekele');
  await failFiveTimes(system, 'bekele');
  await almaz.post(`/api/users/${id}/unlock`);

  for (let count = 0; count < 4; count++) await attempt(system, 'bekele');

  expect((await system.client().post('/api/session', credentials)).status).toBe(201);
});

test('signing in forgets the failed attempts before it', async ({ system }) => {
  const almaz = await system.signInAsAdministrator();
  const { credentials } = await createUser(almaz, 'bekele');

  for (let round = 0; round < 2; round++) {
    for (let count = 0; count < 4; count++) await attempt(system, 'bekele');
    expect((await system.client().post('/api/session', credentials)).status).toBe(201);
  }
});

test('a locked account answers like a username that does not exist', async ({ system }) => {
  const almaz = await system.signInAsAdministrator();
  const { credentials } = await createUser(almaz, 'bekele');
  const answers = [];

  for (let count = 0; count < 7; count++) {
    answers.push(await attempt(system, 'bekele'), await attempt(system, 'nobody'));
  }
  // Not even the right password may tell that there is an account and that it is locked.
  answers.push(await system.client().post('/api/session', credentials));

  for (const { status, body, headers } of answers) {
    expect(status).toBe(401);
    expect(body).toEqual(answers[0]!.body);
    expect(headers.getSetCookie()).toEqual([]);
  }
});

test('of many attempts at once, only the first five are judged', async ({ system }) => {
  const almaz = await system.signInAsAdministrator();
  const { id } = await createUser(almaz, 'bekele');

  await Promise.all(Array.from({ length: 30 }, () => attempt(system, 'bekele')));

  expect((await almaz.get(`/api/users/${id}`)).body.locked).toBe(true);
  const failed = await auditEntries(system, 'identity.sign_in_failed');
  const reasons = failed.map(({ details }) => details.reason);
  expect(reasons.filter((reason) => reason === 'wrong_password')).toHaveLength(5);
  expect(reasons.filter((reason) => reason === 'locked')).toHaveLength(25);
  expect(await auditEntries(system, 'identity.account_locked')).toHaveLength(1);
});

test('locking leaves open sessions alone, so that nobody can throw a colleague out', async ({
  system,
}) => {
  const almaz = await system.signInAsAdministrator();
  const chaltu = await signInWith(system, { role: 'system_administrator' });

  await failFiveTimes(system, 'almaz');

  expect((await almaz.get('/api/users')).body.items[0]).toMatchObject({
    username: 'almaz',
    locked: true,
  });
  // The open session cannot unlock its own account, see password.test.ts, but a colleague's can.
  const { id } = (await almaz.get('/api/session')).body.user;
  expect((await chaltu.post(`/api/users/${id}/unlock`)).status).toBe(200);
  expect((await system.client().post('/api/session', ADMINISTRATOR)).status).toBe(201);
});

test('locking and unlocking are logged', async ({ system }) => {
  const almaz = await system.signInAsAdministrator();
  const almazId = (await almaz.get('/api/session')).body.user.id;
  const { id } = await createUser(almaz, 'bekele');

  await failFiveTimes(system, 'bekele');
  await almaz.post(`/api/users/${id}/unlock`);
  await almaz.post(`/api/users/${id}/unlock`);

  const entries = (await auditEntries(system)).filter(({ action }) => /locked$/.test(action));
  expect(entries).toMatchObject([
    {
      action: 'identity.account_locked',
      actor_id: null,
      record_type: 'identity.account',
      record_id: id,
      changes: { locked: { old: false, new: true } },
    },
    {
      action: 'identity.account_unlocked',
      actor_id: almazId,
      record_id: id,
      changes: { locked: { old: true, new: false } },
    },
  ]);
  expect(entries).toHaveLength(2);
});

test('nobody but a System Administrator can unlock accounts, reset passwords or two-step', async ({
  system,
}) => {
  const almaz = await system.signInAsAdministrator();
  const { id } = await createUser(almaz, 'bekele');
  const officer = await signInWith(
    system,
    { role: 'records_officer' },
    { role: 'hr_officer' },
    { role: 'hr_head' },
    { role: 'attendance_operator' },
    { role: 'section_head', sectionId: YOUTH },
    { role: 'auditor' },
  );

  for (const [browser, status] of [
    [officer, 403],
    [system.client(), 401],
  ] as const) {
    const answers = [
      await browser.post(`/api/users/${id}/unlock`),
      await browser.put(`/api/users/${id}/password`, { password: 'another-passphrase' }),
      await browser.delete(`/api/users/${id}/two-step`),
    ];
    expect(answers.map((answer) => answer.status)).toEqual([status, status, status]);
  }
});

test('a sign-in that meets a deactivation leaves no session for later', async ({ system }) => {
  const almaz = await system.signInAsAdministrator();
  const { id, credentials } = await createUser(almaz, 'bekele');
  const browser = system.client();

  await whileChangesWait(system, 2, (waiting) => [
    browser.post('/api/session', credentials),
    waiting(1).then(() => almaz.patch(`/api/users/${id}`, { active: false })),
  ]);
  await almaz.patch(`/api/users/${id}`, { active: true });

  expect((await browser.get('/api/session')).status).toBe(401);
});

test('a sign-in that meets a role change is ended by it', async ({ system }) => {
  const almaz = await system.signInAsAdministrator();
  const { id, credentials } = await createUser(almaz, 'bekele');
  const browser = system.client();

  await whileChangesWait(system, 2, (waiting) => [
    browser.post('/api/session', credentials),
    waiting(1).then(() => almaz.post(`/api/users/${id}/grants`, { role: 'auditor' })),
  ]);

  expect((await browser.get('/api/session')).status).toBe(401);
});
