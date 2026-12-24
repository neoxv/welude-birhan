import { expect } from 'vitest';
import { ADMINISTRATOR } from '../support/system.ts';
import { test } from '../support/test.ts';

test('someone who has not signed in has no session', async ({ system }) => {
  const { status, body } = await system.client().get('/api/session');

  expect(status).toBe(401);
  expect(body.code).toBe('identity.not_signed_in');
});

test('signing out ends the session at once, even for a copy of its cookie', async ({ system }) => {
  const browser = await system.signInAsAdministrator();
  const stolen = browser.copy();

  expect((await browser.delete('/api/session')).status).toBe(204);

  expect((await browser.get('/api/session')).status).toBe(401);
  expect((await stolen.get('/api/session')).status).toBe(401);
});

test('signing out leaves sessions on other devices open', async ({ system }) => {
  const computer = await system.signInAsAdministrator();
  const phone = await system.signInAsAdministrator();

  await computer.delete('/api/session');

  expect((await phone.get('/api/session')).status).toBe(200);
});

test('signing in again replaces the session of that browser', async ({ system }) => {
  const browser = await system.signInAsAdministrator();
  const before = browser.copy();

  await browser.post('/api/session', ADMINISTRATOR);

  expect((await browser.get('/api/session')).status).toBe(200);
  expect((await before.get('/api/session')).status).toBe(401);
});

test('scripts and other sites cannot use the session cookie', async ({ system }) => {
  const { headers } = await system.client().post('/api/session', ADMINISTRATOR);

  const [cookie, ...others] = headers.getSetCookie();
  expect(others).toEqual([]);
  expect(cookie).toMatch(/^__Host-session=[\w-]{43}; Path=\/; HttpOnly; Secure; SameSite=Strict$/);
});
