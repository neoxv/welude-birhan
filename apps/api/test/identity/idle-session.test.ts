import { expect } from 'vitest';
import { auditEntries } from '../support/audit.ts';
import type { TestClient } from '../support/client.ts';
import { ADMINISTRATOR, type TestSystem } from '../support/system.ts';
import { test } from '../support/test.ts';

/** Signs in to a system in which sessions end, unlike in other tests. */
async function signIn(system: TestSystem): Promise<TestClient> {
  system.protectAccounts();
  return system.signInAsAdministrator();
}

test('a session ends after 30 idle minutes and says why', async ({ system }) => {
  const browser = await signIn(system);
  expect((await browser.get('/api/session')).body.idleMinutes).toBe(30);
  system.clock.advance({ minutes: 29 });
  expect((await browser.get('/api/two-step')).status).toBe(200);
  system.clock.advance({ minutes: 29 });
  expect((await browser.get('/api/two-step')).status).toBe(200);

  system.clock.advance({ minutes: 30 });

  // A page asks for several things at once, and each answer has to give the reason.
  const answers = await Promise.all(
    ['session', 'two-step', 'two-step'].map((p) => browser.get(`/api/${p}`)),
  );
  for (const { status, body } of [...answers, await browser.get('/api/session')]) {
    expect(status).toBe(401);
    expect(body.code).toBe('identity.session_idle');
  }
});

test('the idle time is a setting, which applies at once to open sessions', async ({ system }) => {
  // Without the rule that would send this administrator to set up two-step sign-in first.
  const almaz = await system.signInAsAdministrator();
  const browser = await signIn(system);
  const setIdleMinutes = async (idleMinutes: number) => {
    system.protectAccounts(false);
    await almaz.patch('/api/settings/thresholds', { idleMinutes });
    system.protectAccounts();
  };

  await setIdleMinutes(60);
  system.clock.advance({ minutes: 59 });
  expect((await browser.get('/api/session')).body.idleMinutes).toBe(60);

  await setIdleMinutes(10);
  system.clock.advance({ minutes: 9 });
  expect((await browser.get('/api/session')).body.idleMinutes).toBe(10);
  system.clock.advance({ minutes: 10 });
  expect((await browser.get('/api/session')).body.code).toBe('identity.session_idle');
});

test('an idle session stays ended', async ({ system }) => {
  const browser = await signIn(system);
  system.clock.advance({ minutes: 30 });
  await browser.get('/api/session');

  system.clock.advance({ minutes: -20 });

  expect((await browser.get('/api/session')).status).toBe(401);
});

test('requests that a page makes by itself do not keep a session alive', async ({ system }) => {
  const browser = await signIn(system);

  // The page asks every five minutes, and tells for how long the user has done nothing.
  for (let idle = 5; idle < 30; idle += 5) {
    system.clock.advance({ minutes: 5 });
    const { status } = await browser.get('/api/two-step', { 'x-idle-seconds': `${idle * 60}` });
    expect(status).toBe(200);
  }
  system.clock.advance({ minutes: 5 });

  const { body } = await browser.get('/api/two-step', { 'x-idle-seconds': '1800' });
  expect(body.code).toBe('identity.session_idle');
});

test('a page that asks by itself passes on when the user was last active', async ({ system }) => {
  const browser = await signIn(system);
  system.clock.advance({ minutes: 20 });
  await browser.get('/api/session', { 'x-idle-seconds': '300' });

  system.clock.advance({ minutes: 24 });
  expect((await browser.get('/api/session', { 'x-idle-seconds': '1740' })).status).toBe(200);
  system.clock.advance({ minutes: 1 });
  expect((await browser.get('/api/session', { 'x-idle-seconds': '1800' })).status).toBe(401);
});

test('an unattended page does not shorten a session that is used in another tab', async ({
  system,
}) => {
  const browser = await signIn(system);
  system.clock.advance({ minutes: 20 });
  await browser.get('/api/session');
  await browser.get('/api/session', { 'x-idle-seconds': '1200' });

  system.clock.advance({ minutes: 29 });

  expect((await browser.get('/api/session')).status).toBe(200);
});

test('a claim to have been active cannot bring back a session or outlast the clock', async ({
  system,
}) => {
  const browser = await signIn(system);
  system.clock.advance({ minutes: 1 });
  for (const claim of ['-999999', 'never', '1e9', '']) {
    expect((await browser.get('/api/session', { 'x-idle-seconds': claim })).status).toBe(200);
  }

  system.clock.advance({ minutes: 30 });

  expect((await browser.get('/api/session', { 'x-idle-seconds': '-60' })).status).toBe(401);
});

test('signing in again after an idle session works, and is not logged as signing out', async ({
  system,
}) => {
  const browser = await signIn(system);
  system.clock.advance({ hours: 2 });
  await browser.get('/api/session');

  expect((await browser.post('/api/session', ADMINISTRATOR)).status).toBe(201);

  expect((await browser.get('/api/session')).status).toBe(200);
  expect(await auditEntries(system, 'identity.signed_out')).toEqual([]);
});
