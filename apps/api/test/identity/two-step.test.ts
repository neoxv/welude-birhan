import { expect, test as base, vi } from 'vitest';
import { Encryption } from '../../src/platform/encryption.ts';
import { auditEntries } from '../support/audit.ts';
import { codeAt } from '../support/authenticator.ts';
import type { TestClient } from '../support/client.ts';
import { queryAsOwner } from '../support/postgres.ts';
import { ADMINISTRATOR, startTestSystem, type TestSystem } from '../support/system.ts';
import { createUser } from '../support/users.ts';

/** Unlike other tests, these start with every rule that protects accounts. */
const test = base.extend<{ system: TestSystem }>({
  // eslint-disable-next-line no-empty-pattern
  system: async ({}, use) => {
    const system = await startTestSystem();
    system.protectAccounts();
    await use(system);
    await system.stop();
  },
});

interface Credentials {
  username: string;
  password: string;
}

/** Turns on two-step sign-in in this browser, and gives what the user then has at hand. */
async function turnOn(system: TestSystem, browser: TestClient, { password }: Credentials) {
  const { status, body } = await browser.post('/api/two-step/setup');
  expect(status).toBe(200);
  const code = codeAt(body.secret, system.clock.now());
  const confirmed = await browser.put('/api/two-step', { password, code });
  expect(confirmed.status).toBe(200);
  // The code that confirmed the setup is spent, so move on to the next.
  system.clock.advance({ minutes: 1 });
  return {
    secret: body.secret as string,
    recoveryCodes: confirmed.body.recoveryCodes as string[],
    code: () => codeAt(body.secret, system.clock.now()),
  };
}

/** Leaves the account's secret as it is when ENCRYPTION_KEY is no longer the one it was saved with. */
async function encryptWithAnotherKey(system: TestSystem, id: string) {
  const other = new Encryption(Buffer.alloc(32, 'another-key'));
  const stored = other.encrypt('JBSWY3DPEHPK3PXP', `identity.two_step_secret:${id}`);
  await queryAsOwner(
    system.database,
    `UPDATE identity.account SET two_step_secret = '${stored}' WHERE id = '${id}'`,
  );
}

const signIn = (system: TestSystem, credentials: Credentials & { code?: string }) =>
  system.client().post('/api/session', credentials);

/** The first System Administrator with two-step sign-in, and a user without a role. */
async function prepare(system: TestSystem) {
  const almaz = await system.signIn(ADMINISTRATOR);
  const phone = await turnOn(system, almaz, ADMINISTRATOR);
  const user = await createUser(almaz, 'bekele');
  const bekele = await system.signIn(user.credentials);
  return { almaz, phone, bekele, ...user };
}

test('the first System Administrator can do nothing before setting it up', async ({ system }) => {
  const almaz = await system.signIn(ADMINISTRATOR);

  const session = await almaz.get('/api/session');
  expect(session.status).toBe(200);
  expect(session.body.mustSetUpTwoStep).toBe(true);
  for (const { status, body } of [
    await almaz.get('/api/users'),
    await almaz.post('/api/users', { username: 'chaltu', password: 'made-up-passphrase' }),
  ]) {
    expect(status).toBe(403);
    expect(body.code).toBe('identity.two_step_needed');
  }
  expect((await almaz.patch('/api/preferences', { language: 'am' })).status).toBe(200);
  expect((await almaz.get('/api/two-step')).body).toEqual({
    on: false,
    required: true,
    recoveryCodesLeft: 0,
  });

  await turnOn(system, almaz, ADMINISTRATOR);

  expect((await almaz.get('/api/session')).body.mustSetUpTwoStep).toBe(false);
  expect((await almaz.get('/api/users')).status).toBe(200);
  expect((await almaz.get('/api/two-step')).body).toEqual({
    on: true,
    required: true,
    recoveryCodesLeft: 10,
  });
});

test('someone who becomes a System Administrator later must set it up as well', async ({
  system,
}) => {
  const { almaz, id, credentials } = await prepare(system);
  await almaz.post(`/api/users/${id}/grants`, { role: 'system_administrator' });

  const bekele = await system.signIn(credentials);
  expect((await bekele.get('/api/users')).body.code).toBe('identity.two_step_needed');
  await turnOn(system, bekele, credentials);

  expect((await bekele.get('/api/users')).status).toBe(200);
});

test('a role that begins during a session asks for it from that moment', async ({ system }) => {
  const { almaz, id, credentials } = await prepare(system);
  await almaz.post(`/api/users/${id}/grants`, {
    role: 'system_administrator',
    startsOn: '2026-12-21',
  });
  system.clock.set('2026-12-20T20:55:00Z');
  const bekele = await system.signIn(credentials);
  expect((await bekele.get('/api/session')).body.mustSetUpTwoStep).toBe(false);

  system.clock.set('2026-12-20T21:00:00Z');

  expect((await bekele.get('/api/session')).body.mustSetUpTwoStep).toBe(true);
  expect((await bekele.get('/api/users')).body.code).toBe('identity.two_step_needed');
});

test('signing in then takes the password and a code', async ({ system }) => {
  const { phone } = await prepare(system);

  const withoutCode = await signIn(system, ADMINISTRATOR);
  expect(withoutCode.status).toBe(401);
  expect(withoutCode.body.code).toBe('identity.code_required');
  expect(withoutCode.headers.getSetCookie()).toEqual([]);

  const code = phone.code();
  const wrongPassword = await signIn(system, { ...ADMINISTRATOR, password: 'wrong', code });
  expect(wrongPassword.body.code).toBe('identity.invalid_credentials');
  const wrongCode = await signIn(system, {
    ...ADMINISTRATOR,
    code: code === '000000' ? '000001' : '000000',
  });
  expect(wrongCode.status).toBe(401);
  expect(wrongCode.body.code).toBe('identity.invalid_code');

  const spaced = `${code.slice(0, 3)} ${code.slice(3)}`;
  expect((await signIn(system, { ...ADMINISTRATOR, code: spaced })).status).toBe(201);
});

test('a code works for the half minutes next to its own, and only once', async ({ system }) => {
  const { phone } = await prepare(system);
  system.clock.set('2026-12-20T10:00:00Z');
  const codeOf = (moment: string) => codeAt(phone.secret, moment);
  const attempt = async (moment: string) =>
    (await signIn(system, { ...ADMINISTRATOR, code: codeOf(moment) })).status;

  expect(await attempt('2026-12-20T09:59:00Z')).toBe(401);
  expect(await attempt('2026-12-20T10:01:00Z')).toBe(401);
  expect(await attempt('2026-12-20T09:59:30Z')).toBe(201);
  expect(await attempt('2026-12-20T09:59:30Z')).toBe(401);
  const atOnce = await Promise.all([1, 2, 3].map(() => attempt('2026-12-20T10:00:00Z')));
  expect(atOnce.sort()).toEqual([201, 401, 401]);
  // Seen over someone's shoulder: a code from before the last one that was used.
  expect(await attempt('2026-12-20T09:59:30Z')).toBe(401);
});

test('wrong codes count as failed attempts, and the right password does not start over', async ({
  system,
}) => {
  const { almaz, phone } = await prepare(system);
  const wrong = phone.code() === '000000' ? '000001' : '000000';

  for (let count = 0; count < 5; count++) {
    expect((await signIn(system, { ...ADMINISTRATOR, code: wrong })).status).toBe(401);
    await signIn(system, ADMINISTRATOR);
  }

  const right = await signIn(system, { ...ADMINISTRATOR, code: phone.code() });
  expect(right.body.code).toBe('identity.invalid_credentials');
  expect((await almaz.get('/api/users')).body.items[0].locked).toBe(true);
});

test('each recovery code signs in once', async ({ system }) => {
  const { almaz, phone } = await prepare(system);
  const [first, second] = phone.recoveryCodes as [string, string];
  expect(new Set(phone.recoveryCodes).size).toBe(10);

  const attempts = await Promise.all(
    [1, 2, 3].map(() => signIn(system, { ...ADMINISTRATOR, code: first })),
  );
  expect(attempts.map(({ status }) => status).sort()).toEqual([201, 401, 401]);
  // As someone would type it from paper.
  const typed = ` ${second.toLowerCase().replaceAll('-', ' ')} `;
  expect((await signIn(system, { ...ADMINISTRATOR, code: typed })).status).toBe(201);
  expect((await signIn(system, { ...ADMINISTRATOR, code: second })).status).toBe(401);
  expect((await almaz.get('/api/two-step')).body.recoveryCodesLeft).toBe(8);
});

test('a recovery code belongs to one user', async ({ system }) => {
  const { phone, bekele, credentials } = await prepare(system);
  await turnOn(system, bekele, credentials);

  const { status } = await signIn(system, { ...credentials, code: phone.recoveryCodes[0]! });

  expect(status).toBe(401);
});

test('new recovery codes replace the old ones, and take the password', async ({ system }) => {
  const { almaz, phone } = await prepare(system);

  const refused = await almaz.post('/api/two-step/recovery-codes', { password: 'wrong' });
  expect(refused.body.code).toBe('identity.wrong_password');
  const { status, body } = await almaz.post('/api/two-step/recovery-codes', {
    password: ADMINISTRATOR.password,
  });

  expect(status).toBe(200);
  expect(body.recoveryCodes).toHaveLength(10);
  const old = await signIn(system, { ...ADMINISTRATOR, code: phone.recoveryCodes[0]! });
  expect(old.status).toBe(401);
  const renewed = await signIn(system, { ...ADMINISTRATOR, code: body.recoveryCodes[0] });
  expect(renewed.status).toBe(201);
});

test('it is optional for everyone else, who can turn it on and off', async ({ system }) => {
  const { bekele, credentials } = await prepare(system);
  expect((await bekele.get('/api/session')).body.mustSetUpTwoStep).toBe(false);
  expect((await bekele.get('/api/two-step')).body).toMatchObject({ on: false, required: false });
  const renewed = await bekele.post('/api/two-step/recovery-codes', credentials);
  expect(renewed.body.code).toBe('identity.two_step_off');

  const phone = await turnOn(system, bekele, credentials);
  expect((await signIn(system, credentials)).body.code).toBe('identity.code_required');

  const refused = await bekele.delete('/api/two-step', { password: 'wrong' });
  expect(refused.body.code).toBe('identity.wrong_password');
  const off = await bekele.delete('/api/two-step', { password: credentials.password });
  expect(off.status).toBe(204);
  expect((await signIn(system, credentials)).status).toBe(201);

  // Turning it on again starts afresh: the codes from before stay worthless.
  await turnOn(system, bekele, credentials);
  const old = await signIn(system, { ...credentials, code: phone.recoveryCodes[0]! });
  expect(old.status).toBe(401);
});

test('a System Administrator cannot turn it off, but can move to another phone', async ({
  system,
}) => {
  const { almaz, phone: old } = await prepare(system);

  const off = await almaz.delete('/api/two-step', { password: ADMINISTRATOR.password });
  expect(off.status).toBe(409);
  expect(off.body.code).toBe('identity.two_step_needed');

  const phone = await turnOn(system, almaz, ADMINISTRATOR);
  expect((await signIn(system, { ...ADMINISTRATOR, code: old.code() })).status).toBe(401);
  const code = old.recoveryCodes[0]!;
  expect((await signIn(system, { ...ADMINISTRATOR, code })).status).toBe(401);
  expect((await signIn(system, { ...ADMINISTRATOR, code: phone.code() })).status).toBe(201);
});

test('it is on only after a code and the password have shown that it works', async ({ system }) => {
  const { bekele, credentials } = await prepare(system);
  const { password } = credentials;
  const early = await bekele.put('/api/two-step', { password, code: '123456' });
  expect(early.status).toBe(409);
  expect(early.body.code).toBe('identity.two_step_not_begun');

  const { body } = await bekele.post('/api/two-step/setup');
  const code = codeAt(body.secret, system.clock.now());
  const wrong = await bekele.put('/api/two-step', {
    password,
    code: code === '000000' ? '000001' : '000000',
  });
  expect(wrong.status).toBe(400);
  expect(wrong.body.code).toBe('identity.invalid_code');
  const guessed = await bekele.put('/api/two-step', { password: 'guess', code });
  expect(guessed.body.code).toBe('identity.wrong_password');

  expect((await signIn(system, credentials)).status).toBe(201);
});

test('the QR code names the school and the user, in the form that apps read', async ({
  system,
}) => {
  const { bekele } = await prepare(system);

  const { secret, uri } = (await bekele.post('/api/two-step/setup')).body;

  const { protocol, host, pathname, searchParams } = new URL(uri);
  expect([protocol, host]).toEqual(['otpauth:', 'totp']);
  expect(decodeURIComponent(pathname)).toBe('/Welude Birhan:bekele');
  expect(searchParams.get('secret')).toBe(secret);
  expect(searchParams.get('issuer')).toBe('Welude Birhan');
  // Apps such as Google Authenticator ignore other values, and would then show wrong codes.
  expect(searchParams.get('algorithm') ?? 'SHA1').toBe('SHA1');
  expect(searchParams.get('digits') ?? '6').toBe('6');
  expect(searchParams.get('period') ?? '30').toBe('30');
});

test('turning it on ends the sessions that were opened without it', async ({ system }) => {
  const { bekele, credentials } = await prepare(system);
  const elsewhere = await system.signIn(credentials);

  await turnOn(system, bekele, credentials);

  expect((await bekele.get('/api/session')).status).toBe(200);
  expect((await elsewhere.get('/api/session')).status).toBe(401);
});

test('a System Administrator helps someone who lost the phone and the codes', async ({
  system,
}) => {
  const { almaz, bekele, id, credentials } = await prepare(system);
  await turnOn(system, bekele, credentials);
  expect((await almaz.get(`/api/users/${id}`)).body.twoStep).toBe(true);

  expect((await almaz.delete(`/api/users/${id}/two-step`)).status).toBe(204);

  expect((await almaz.get(`/api/users/${id}`)).body.twoStep).toBe(false);
  expect((await bekele.get('/api/session')).status).toBe(401);
  expect((await signIn(system, credentials)).status).toBe(201);
});

test('another System Administrator who gets this help must set it up again', async ({ system }) => {
  const { almaz, bekele, id, credentials } = await prepare(system);
  await turnOn(system, bekele, credentials);
  await almaz.post(`/api/users/${id}/grants`, { role: 'system_administrator' });

  await almaz.delete(`/api/users/${id}/two-step`);

  const again = await system.signIn(credentials);
  expect((await again.get('/api/users')).body.code).toBe('identity.two_step_needed');
});

test('nobody turns off their own on the page for managing users', async ({ system }) => {
  const { almaz } = await prepare(system);
  const { id } = (await almaz.get('/api/session')).body.user;

  const own = await almaz.delete(`/api/users/${id}/two-step`);
  const nobody = await almaz.delete('/api/users/00000000-0000-4000-8000-000000000000/two-step');

  expect(own.body.code).toBe('identity.own_account');
  expect(nobody.body.code).toBe('identity.user_not_found');
});

test('someone who has not signed in has no two-step sign-in to change', async ({ system }) => {
  const nobody = system.client();
  const password = ADMINISTRATOR.password;
  for (const { status } of [
    await nobody.get('/api/two-step'),
    await nobody.post('/api/two-step/setup'),
    await nobody.put('/api/two-step', { password, code: '123456' }),
    await nobody.post('/api/two-step/recovery-codes', { password }),
    await nobody.delete('/api/two-step', { password }),
  ]) {
    expect(status).toBe(401);
  }
});

test('the changes are logged, without a secret or a code', async ({ system }) => {
  const { almaz, phone, bekele, id, credentials } = await prepare(system);
  await turnOn(system, bekele, credentials);
  const moved = await turnOn(system, bekele, credentials);
  await bekele.post('/api/two-step/recovery-codes', { password: credentials.password });
  await bekele.delete('/api/two-step', { password: credentials.password });
  await turnOn(system, bekele, credentials);
  await almaz.delete(`/api/users/${id}/two-step`);
  await almaz.delete(`/api/users/${id}/two-step`);
  await signIn(system, { ...ADMINISTRATOR, code: 'WRONG' });
  await signIn(system, { ...ADMINISTRATOR, code: phone.code() });
  await signIn(system, { ...ADMINISTRATOR, code: phone.recoveryCodes[0]! });

  const entries = await auditEntries(system);
  const ofBekele = entries
    .filter(({ record_id, action }) => record_id === id && /two_step|recovery/.test(action))
    .map(({ action, actor_username }) => [action, actor_username]);
  expect(ofBekele).toEqual([
    ['identity.two_step_turned_on', 'bekele'],
    ['identity.two_step_moved', 'bekele'],
    ['identity.recovery_codes_renewed', 'bekele'],
    ['identity.two_step_turned_off', 'bekele'],
    ['identity.two_step_turned_on', 'bekele'],
    ['identity.two_step_reset', 'almaz'],
  ]);
  expect(entries.slice(-3)).toMatchObject([
    { action: 'identity.sign_in_failed', details: { reason: 'wrong_code' } },
    { action: 'identity.signed_in', details: { secondStep: 'app' } },
    { action: 'identity.signed_in', details: { secondStep: 'recovery_code' } },
  ]);
  const log = JSON.stringify(entries);
  for (const secret of [phone.secret, moved.secret, phone.recoveryCodes[0]!]) {
    expect(log).not.toContain(secret);
  }
});

test('a right password that stops at the code is logged each time, with the same answer as before', async ({
  system,
}) => {
  const { credentials, id, bekele } = await prepare(system);
  const phone = await turnOn(system, bekele, credentials);
  const before = (await auditEntries(system)).length;

  const missing = [await signIn(system, credentials), await signIn(system, credentials)];
  const wrong = await signIn(system, { ...credentials, code: 'WRONG' });

  for (const { status, body } of missing) {
    expect(status).toBe(401);
    expect(body).toEqual({ code: 'identity.code_required', message: 'A code is needed too' });
  }
  expect(wrong.body).toEqual({ code: 'identity.invalid_code', message: 'The code is not valid' });
  const asked = {
    action: 'identity.code_asked',
    actor_id: null,
    record_type: 'identity.account',
    record_id: id,
  };
  expect((await auditEntries(system)).slice(before)).toMatchObject([
    asked,
    asked,
    { action: 'identity.sign_in_failed', record_id: id, details: { reason: 'wrong_code' } },
  ]);
  // Being asked for the code is a step on the way in, and not a failed attempt.
  for (let count = 0; count < 5; count++) await signIn(system, credentials);
  expect((await signIn(system, { ...credentials, code: phone.code() })).status).toBe(201);
});

test('secrets and recovery codes cannot be read in the database, or moved to another user', async ({
  system,
}) => {
  const { phone, bekele, credentials } = await prepare(system);
  const theirs = await turnOn(system, bekele, credentials);
  await bekele.post('/api/two-step/setup');
  const stored = JSON.stringify([
    await queryAsOwner(system.database, 'SELECT * FROM identity.account'),
    await queryAsOwner(
      system.database,
      `SELECT encode(code_hash, 'escape'), encode(code_hash, 'hex') FROM identity.recovery_code`,
    ),
  ]);
  for (const secret of [phone.secret, theirs.secret, ...phone.recoveryCodes]) {
    expect(stored).not.toContain(secret);
    expect(stored).not.toContain(secret.replaceAll('-', ''));
  }

  // Whoever can write to the database still cannot give someone else's account their own phone.
  await queryAsOwner(
    system.database,
    `UPDATE identity.account SET two_step_secret =
       (SELECT two_step_secret FROM identity.account WHERE username = 'bekele')
     WHERE username = 'almaz'`,
  );
  // The API logs the error that this causes on purpose.
  const errors = vi.spyOn(process.stderr, 'write').mockReturnValue(true);
  const { status } = await signIn(system, { ...ADMINISTRATOR, code: theirs.code() });
  errors.mockRestore();
  expect(status).toBe(401);
});

test('after the encryption key has changed, codes are refused with the reason, and recovery codes work', async ({
  system,
}) => {
  const { credentials, id, bekele } = await prepare(system);
  const phone = await turnOn(system, bekele, credentials);
  await encryptWithAnotherKey(system, id);
  let log = '';
  const errors = vi
    .spyOn(process.stderr, 'write')
    .mockImplementation((text) => ((log += String(text)), true));

  const refused = [];
  for (let count = 0; count < 6; count++) {
    refused.push(await signIn(system, { ...credentials, code: phone.code() }));
  }
  const stranger = await signIn(system, { ...credentials, password: 'guess', code: phone.code() });
  errors.mockRestore();

  // Six times, because it is not the user's mistake and must not lock the account.
  for (const { status, body } of refused) {
    expect(status).toBe(401);
    expect(body.code).toBe('identity.codes_unreadable');
  }
  expect(stranger.body.code).toBe('identity.invalid_credentials');
  expect(log).toContain(`identity.two_step_secret:${id} cannot be decrypted`);
  expect(log).toContain('ENCRYPTION_KEY');
  for (const secret of [phone.secret, phone.code(), credentials.password]) {
    expect(log).not.toContain(secret);
  }
  const failed = await auditEntries(system, 'identity.sign_in_failed');
  expect(failed[0]).toMatchObject({ record_id: id, details: { reason: 'codes_unreadable' } });

  const browser = system.client();
  const recovered = { ...credentials, code: phone.recoveryCodes[0]! };
  expect((await browser.post('/api/session', recovered)).status).toBe(201);
  const moved = await turnOn(system, browser, credentials);
  expect((await signIn(system, { ...credentials, code: moved.code() })).status).toBe(201);
});
