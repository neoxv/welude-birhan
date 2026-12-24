import { expect, vi } from 'vitest';
import { auditEntries } from '../support/audit.ts';
import { queryAsOwner } from '../support/postgres.ts';
import { ADMINISTRATOR } from '../support/system.ts';
import { test } from '../support/test.ts';
import { createUser, signInWith, YOUTH } from '../support/users.ts';

test('creating, changing and deactivating an account are logged with who, when and what', async ({
  system,
}) => {
  const almaz = await system.signInAsAdministrator();
  const almazId = (await almaz.get('/api/session')).body.user.id;
  system.clock.set('2026-12-21T07:00:00Z');

  const { id } = await createUser(almaz, 'bekele', [{ role: 'section_head', sectionId: YOUTH }]);
  const [grant] = (await almaz.get(`/api/users/${id}`)).body.grants;
  await almaz.delete(`/api/users/${id}/grants/${grant.id}`);
  await almaz.patch(`/api/users/${id}`, { active: false });
  await almaz.patch(`/api/users/${id}`, { active: false });
  await almaz.patch(`/api/users/${id}`, { active: true });

  const entries = (await auditEntries(system)).filter(({ record_id }) => record_id === id);
  for (const entry of entries) {
    expect(entry).toMatchObject({
      recorded_at: new Date('2026-12-21T07:00:00Z'),
      actor_id: almazId,
      actor_username: 'almaz',
      record_type: 'identity.account',
    });
  }
  expect(entries.map(({ action, changes }) => [action, changes])).toEqual([
    [
      'identity.account_created',
      { username: { old: null, new: 'bekele' }, password: { sensitive: true } },
    ],
    [
      'identity.role_granted',
      {
        role: { old: null, new: 'section_head' },
        sectionId: { old: null, new: YOUTH },
        startsOn: { old: null, new: '2026-12-21' },
      },
    ],
    [
      'identity.role_withdrawn',
      {
        role: { old: 'section_head', new: null },
        sectionId: { old: YOUTH, new: null },
        startsOn: { old: '2026-12-21', new: null },
      },
    ],
    ['identity.account_deactivated', { active: { old: true, new: false } }],
    ['identity.account_activated', { active: { old: false, new: true } }],
  ]);
});

test('signing in and out are logged, and so is each failed attempt', async ({ system }) => {
  const almaz = await system.signInAsAdministrator();
  const { id } = (await almaz.get('/api/session')).body.user;
  await almaz.delete('/api/session');
  await system.client().post('/api/session', { ...ADMINISTRATOR, password: 'wrong' });
  await system.client().post('/api/session', { username: 'my-secret-phrase', password: 'x' });

  const [, signedIn, signedOut, wrongPassword, unknown] = await auditEntries(system);

  const account = { record_type: 'identity.account', record_id: id };
  expect(signedIn).toMatchObject({ action: 'identity.signed_in', actor_id: id, ...account });
  expect(signedOut).toMatchObject({ action: 'identity.signed_out', actor_id: id, ...account });
  expect(wrongPassword).toMatchObject({
    action: 'identity.sign_in_failed',
    actor_id: null,
    ...account,
    details: { reason: 'wrong_password' },
  });
  expect(unknown).toMatchObject({
    action: 'identity.sign_in_failed',
    actor_id: null,
    record_id: null,
    details: { reason: 'unknown_username' },
  });
});

test('no password reaches the log, not even one typed in the wrong field', async ({ system }) => {
  const almaz = await system.signInAsAdministrator();
  const { credentials } = await createUser(almaz, 'bekele');
  await system.client().post('/api/session', { username: credentials.password, password: 'x' });
  await system.client().post('/api/session', { ...credentials, password: 'nearly-right' });

  const log = JSON.stringify(await auditEntries(system));

  for (const secret of [ADMINISTRATOR.password, credentials.password, 'nearly-right', 'argon2']) {
    expect(log).not.toContain(secret);
  }
});

test('the first System Administrator is logged as created by the system itself', async ({
  system,
}) => {
  const [first] = await auditEntries(system);

  expect(first).toMatchObject({
    action: 'identity.first_administrator_created',
    actor_id: null,
    changes: { username: { old: null, new: 'almaz' }, password: { sensitive: true } },
  });
});

test('a refused attempt is logged with what was asked for', async ({ system }) => {
  const officer = await signInWith(system, { role: 'records_officer' });
  const { user } = (await officer.get('/api/session')).body;

  const { status } = await officer.get('/api/users?search=0900000000');

  expect(status).toBe(403);
  const entries = await auditEntries(system, 'identity.access_refused');
  expect(entries).toHaveLength(1);
  expect(entries[0]).toMatchObject({
    actor_id: user.id,
    actor_username: user.username,
    details: { method: 'GET', path: '/api/users', needed: ['users.manage'] },
  });
});

test('a refused attempt is logged without what was typed into the address', async ({ system }) => {
  const operator = await signInWith(system, { role: 'attendance_operator' });

  expect((await operator.get('/api/people/Hana%20Dawit')).status).toBe(403);

  const [entry] = await auditEntries(system, 'identity.access_refused');
  expect(entry!.details).toEqual({
    method: 'GET',
    path: '/api/people/:id',
    needed: ['basic_details.view'],
  });
});

test('a change that cannot be logged is not made', async ({ system }) => {
  const almaz = await system.signInAsAdministrator();
  const { id, credentials } = await createUser(almaz, 'bekele', [{ role: 'auditor' }]);
  const bekele = await system.signIn(credentials);
  const before = (await almaz.get('/api/users')).body;
  await queryAsOwner(system.database, 'REVOKE INSERT ON audit.entry FROM wbssms_app');
  // Nest logs the errors that this test causes on purpose.
  const errors = vi.spyOn(process.stderr, 'write').mockReturnValue(true);

  for (const { status } of [
    await almaz.post('/api/users', { username: 'chaltu', password: 'made-up-passphrase' }),
    await almaz.patch(`/api/users/${id}`, { active: false }),
    await almaz.post(`/api/users/${id}/grants`, { role: 'hr_head' }),
    await almaz.delete(`/api/users/${id}/grants/${before.items[1].grants[0].id}`),
    await system.client().post('/api/session', credentials),
    await bekele.delete('/api/session'),
    await bekele.patch('/api/preferences', { language: 'am' }),
  ]) {
    expect(status).toBe(500);
  }
  errors.mockRestore();

  expect((await almaz.get('/api/users')).body).toEqual(before);
  const session = await bekele.get('/api/session');
  expect(session.status).toBe(200);
  expect(session.body.user.preferences.language).toBe('en');
});

test('a refusal that cannot be logged still opens nothing, and the API keeps running', async ({
  system,
}) => {
  const officer = await signInWith(system, { role: 'records_officer' });
  await queryAsOwner(system.database, 'REVOKE INSERT ON audit.entry FROM wbssms_app');
  const errors = vi.spyOn(process.stderr, 'write').mockReturnValue(true);

  const refused = await officer.get('/api/users');
  errors.mockRestore();

  expect(refused.status).toBe(500);
  expect(refused.body.items).toBeUndefined();
  expect((await officer.get('/api/session')).status).toBe(200);
});

test('a change that fails leaves no entry', async ({ system }) => {
  const almaz = await system.signInAsAdministrator();
  const { id } = (await almaz.get('/api/session')).body.user;
  const before = await auditEntries(system);

  await almaz.post('/api/users', ADMINISTRATOR);
  await almaz.patch(`/api/users/${id}`, { active: false });

  expect(await auditEntries(system)).toEqual(before);
});

test.for([
  "UPDATE audit.entry SET actor_username = 'someone'",
  'DELETE FROM audit.entry',
  'TRUNCATE audit.entry',
  'DROP TABLE audit.entry',
  'ALTER TABLE audit.entry DISABLE TRIGGER ALL',
  'GRANT ALL ON audit.entry TO wbssms_app',
])('the application account cannot run: %s', async (statement, { system }) => {
  const asApplication = { ...system.database, ownerUrl: system.database.applicationUrl };
  const before = await auditEntries(system);

  expect(await queryAsOwner(asApplication, 'SELECT id FROM audit.entry')).toHaveLength(1);
  if (statement.startsWith('GRANT')) {
    // PostgreSQL only warns that nothing was granted.
    await queryAsOwner(asApplication, statement);
    await expect(queryAsOwner(asApplication, 'DELETE FROM audit.entry')).rejects.toThrow(
      'permission denied',
    );
  } else {
    await expect(queryAsOwner(asApplication, statement)).rejects.toThrow(
      /permission denied|must be owner/,
    );
  }

  expect(await auditEntries(system)).toEqual(before);
});
