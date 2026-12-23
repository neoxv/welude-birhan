import { expect } from 'vitest';
import { queryAsOwner } from '../support/postgres.ts';
import { ADMINISTRATOR } from '../support/system.ts';
import { test } from '../support/test.ts';

test('a System Administrator signs in with a username and password', async ({ system }) => {
  system.clock.set('2026-12-20T06:30:00Z');
  const browser = system.client();

  const signIn = await browser.post('/api/session', ADMINISTRATOR);
  expect(signIn.status).toBe(201);

  const session = await browser.get('/api/session');
  expect(session.status).toBe(200);
  expect(session.body).toEqual({
    user: {
      id: expect.any(String),
      username: 'almaz',
      roles: ['system_administrator'],
      preferences: { language: 'en', calendar: 'ethiopian' },
      grants: [
        {
          id: expect.any(String),
          role: 'system_administrator',
          sectionId: null,
          startsOn: '2026-12-20',
          endsOn: null,
        },
      ],
    },
    signedInAt: '2026-12-20T06:30:00.000Z',
    idleMinutes: expect.any(Number),
    mustSetUpTwoStep: false,
    today: '2026-12-20',
  });
});

test('usernames ignore capitals and surrounding spaces', async ({ system }) => {
  const browser = await system.signIn({ username: ' Almaz ', password: ADMINISTRATOR.password });

  expect((await browser.get('/api/session')).body.user.username).toBe('almaz');
});

test('a wrong password and an unknown username get the same answer', async ({ system }) => {
  const wrongPassword = await system
    .client()
    .post('/api/session', { username: 'almaz', password: 'not-the-passphrase' });
  const unknownUsername = await system
    .client()
    .post('/api/session', { username: 'nobody', password: 'not-the-passphrase' });
  const impossibleUsername = await system
    .client()
    .post('/api/session', { username: '!?', password: 'not-the-passphrase' });

  expect(wrongPassword.status).toBe(401);
  expect(wrongPassword.body.code).toBe('identity.invalid_credentials');
  expect(wrongPassword.headers.getSetCookie()).toEqual([]);
  for (const other of [unknownUsername, impossibleUsername]) {
    expect(other.status).toBe(wrongPassword.status);
    expect(other.body).toEqual(wrongPassword.body);
  }
});

test('an unknown username takes as long to refuse as a wrong password', async ({ system }) => {
  const typicalTime = async (username: string) => {
    const times: number[] = [];
    for (let attempt = 0; attempt < 7; attempt++) {
      const start = performance.now();
      await system.client().post('/api/session', { username, password: 'not-the-passphrase' });
      times.push(performance.now() - start);
    }
    return times.sort((a, b) => a - b)[3]!;
  };

  // Checking a password is slow on purpose, so skipping it for unknown usernames would show.
  expect(await typicalTime('nobody')).toBeGreaterThan((await typicalTime('almaz')) / 2);
});

test('a request without the needed fields is refused', async ({ system }) => {
  const { status, body } = await system.client().post('/api/session', { username: 'almaz' });

  expect(status).toBe(400);
  expect(body.code).toBe('app.invalid_request');
  expect(body.fields).toEqual([{ path: 'password', message: expect.any(String) }]);
});

test('passwords are stored as Argon2id hashes', async ({ system }) => {
  // The one place these tests look into the database: no response may ever contain a hash.
  const rows = await queryAsOwner(system.database, 'SELECT password_hash FROM identity.account');

  expect(rows).toEqual([{ password_hash: expect.stringMatching(/^\$argon2id\$v=19\$/) }]);
});
