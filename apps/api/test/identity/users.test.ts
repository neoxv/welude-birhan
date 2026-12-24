import { expect } from 'vitest';
import { whileChangesWait } from '../support/audit.ts';
import { test } from '../support/test.ts';
import { CHILDREN, createUser, signInWith, YOUTH } from '../support/users.ts';

const BEKELE = { username: 'bekele', password: 'passphrase-of-bekele' };

test('a System Administrator creates an account, which starts without any role', async ({
  system,
}) => {
  const almaz = await system.signInAsAdministrator();

  const created = await almaz.post('/api/users', { ...BEKELE, username: ' Bekele ' });

  expect(created.status).toBe(201);
  expect(created.body).toEqual({
    id: expect.any(String),
    username: 'bekele',
    active: true,
    locked: false,
    twoStep: false,
    createdAt: '2026-12-20T09:00:00.000Z',
    person: null,
    grants: [],
  });
  expect((await almaz.get(`/api/users/${created.body.id}`)).body).toEqual(created.body);
  const { items } = (await almaz.get('/api/users')).body;
  expect(items.map(({ username }: { username: string }) => username)).toEqual(['almaz', 'bekele']);

  const bekele = await system.signIn(BEKELE);
  const { user } = (await bekele.get('/api/session')).body;
  expect(user).toMatchObject({ roles: [], grants: [] });
  expect((await bekele.get('/api/users')).status).toBe(403);
});

test('a username that is taken, or a weak password, is refused', async ({ system }) => {
  const almaz = await system.signInAsAdministrator();
  await almaz.post('/api/users', BEKELE);

  const taken = await almaz.post('/api/users', { ...BEKELE, username: 'BEKELE' });
  const weak = await almaz.post('/api/users', { username: 'chaltu', password: 'short' });

  expect(taken.status).toBe(409);
  expect(taken.body.code).toBe('identity.username_taken');
  expect(weak.status).toBe(400);
  expect(weak.body.fields).toEqual([{ path: 'password', message: expect.any(String) }]);
});

test('an unknown user is not found', async ({ system }) => {
  const almaz = await system.signInAsAdministrator();
  const nobody = '/api/users/00000000-0000-4000-8000-000000000000';

  for (const { status, body } of [
    await almaz.get(nobody),
    await almaz.patch(nobody, { active: false }),
    await almaz.post(`${nobody}/grants`, { role: 'auditor' }),
    await almaz.delete(`${nobody}/grants/00000000-0000-4000-8000-000000000000`),
  ]) {
    expect(status).toBe(404);
    expect(body.code).toBe('identity.user_not_found');
  }
  expect((await almaz.get('/api/users/not-an-id')).status).toBe(400);
});

test('deactivating an account ends its sessions and looks like a wrong password', async ({
  system,
}) => {
  const almaz = await system.signInAsAdministrator();
  const { id } = await createUser(almaz, 'bekele', [{ role: 'hr_officer' }]);
  const bekele = await system.signIn(BEKELE);

  const deactivated = await almaz.patch(`/api/users/${id}`, { active: false });

  expect(deactivated.body.active).toBe(false);
  expect((await bekele.get('/api/session')).status).toBe(401);
  const refused = await system.client().post('/api/session', BEKELE);
  const wrong = await system.client().post('/api/session', { ...BEKELE, password: 'wrong' });
  expect(refused.status).toBe(401);
  expect(refused.body).toEqual(wrong.body);

  await almaz.patch(`/api/users/${id}`, { active: true });
  const again = await system.signIn(BEKELE);
  expect((await again.get('/api/session')).body.user.roles).toEqual(['hr_officer']);
});

test('a grant works from its first day to its last, in the time of Addis Ababa', async ({
  system,
}) => {
  const almaz = await system.signInAsAdministrator();
  await createUser(almaz, 'bekele', [
    { role: 'system_administrator', startsOn: '2026-12-22', endsOn: '2026-12-24' },
  ]);
  const bekele = await system.signIn(BEKELE);
  const statusAt = async (now: string) => {
    system.clock.set(now);
    return (await bekele.get('/api/users')).status;
  };

  // Midnight in Addis Ababa is 21:00 UTC. The same session is used throughout.
  expect(await statusAt('2026-12-21T20:59:59Z')).toBe(403);
  expect(await statusAt('2026-12-21T21:00:00Z')).toBe(200);
  expect(await statusAt('2026-12-24T20:59:59Z')).toBe(200);
  expect(await statusAt('2026-12-24T21:00:00Z')).toBe(403);
  expect((await bekele.get('/api/session')).body.user.roles).toEqual([]);
});

test('a grant without dates starts today and has no end', async ({ system }) => {
  const almaz = await system.signInAsAdministrator();
  const { id } = await createUser(almaz, 'bekele');

  const { status, body } = await almaz.post(`/api/users/${id}/grants`, { role: 'auditor' });

  expect(status).toBe(201);
  expect(body.grants).toEqual([
    {
      id: expect.any(String),
      role: 'auditor',
      sectionId: null,
      startsOn: '2026-12-20',
      endsOn: null,
    },
  ]);
});

test('a grant cannot end before it starts', async ({ system }) => {
  const almaz = await system.signInAsAdministrator();
  const { id } = await createUser(almaz, 'bekele');

  for (const dates of [
    { startsOn: '2026-12-22', endsOn: '2026-12-21' },
    { endsOn: '2026-12-19' },
  ]) {
    const refused = await almaz.post(`/api/users/${id}/grants`, { role: 'auditor', ...dates });
    expect(refused.status).toBe(400);
    expect(refused.body.code).toBe('identity.ends_before_start');
  }
});

test('a Section Head needs a Section; roles for the whole school cannot have one', async ({
  system,
}) => {
  const almaz = await system.signInAsAdministrator();
  const { id } = await createUser(almaz, 'bekele');
  const grant = (details: object) => almaz.post(`/api/users/${id}/grants`, details);

  const missing = await grant({ role: 'section_head' });
  expect(missing.status).toBe(400);
  expect(missing.body.code).toBe('identity.section_required');
  for (const role of ['system_administrator', 'auditor']) {
    const refused = await grant({ role, sectionId: YOUTH });
    expect(refused.status).toBe(400);
    expect(refused.body.code).toBe('identity.section_not_possible');
  }

  expect((await grant({ role: 'section_head', sectionId: YOUTH })).status).toBe(201);
  expect((await grant({ role: 'section_head', sectionId: CHILDREN })).status).toBe(201);
  expect((await grant({ role: 'hr_officer', sectionId: CHILDREN })).status).toBe(201);
});

test('a role can only be limited to a Section that exists', async ({ system }) => {
  const almaz = await system.signInAsAdministrator();
  const { id } = await createUser(almaz, 'bekele');

  const { status, body } = await almaz.post(`/api/users/${id}/grants`, {
    role: 'section_head',
    sectionId: '00000000-0000-4000-8000-000000000000',
  });

  expect([status, body.code]).toEqual([400, 'settings.section_not_found']);
  expect((await almaz.get(`/api/users/${id}`)).body.grants).toEqual([]);
});

test('the same role cannot be granted twice for the same time and Section', async ({ system }) => {
  const almaz = await system.signInAsAdministrator();
  const { id } = await createUser(almaz, 'bekele', [
    { role: 'auditor', startsOn: '2026-12-20', endsOn: '2026-12-31' },
  ]);
  const grant = (details: object) => almaz.post(`/api/users/${id}/grants`, details);

  const overlapping = await grant({ role: 'auditor', startsOn: '2026-12-31' });
  expect(overlapping.status).toBe(409);
  expect(overlapping.body.code).toBe('identity.role_already_granted');
  expect((await grant({ role: 'auditor', startsOn: '2027-01-01' })).status).toBe(201);

  const twice = await Promise.all([grant({ role: 'hr_head' }), grant({ role: 'hr_head' })]);
  expect(twice.map(({ status }) => status).sort()).toEqual([201, 409]);
});

test('granting or withdrawing a role ends the sessions of that user only', async ({ system }) => {
  const almaz = await system.signInAsAdministrator();
  const { id } = await createUser(almaz, 'bekele');
  const bekele = await system.signIn(BEKELE);

  const { body } = await almaz.post(`/api/users/${id}/grants`, { role: 'hr_officer' });
  expect((await bekele.get('/api/session')).status).toBe(401);

  await bekele.post('/api/session', BEKELE);
  expect((await bekele.get('/api/session')).body.user.roles).toEqual(['hr_officer']);
  const withdrawn = await almaz.delete(`/api/users/${id}/grants/${body.grants[0].id}`);
  expect(withdrawn.status).toBe(204);
  expect((await bekele.get('/api/session')).status).toBe(401);

  await bekele.post('/api/session', BEKELE);
  expect((await bekele.get('/api/session')).body.user.roles).toEqual([]);
  expect((await almaz.get(`/api/users/${id}`)).body.grants).toEqual([]);
  expect((await almaz.get('/api/session')).status).toBe(200);
});

test('a grant can be withdrawn once, and only from the user who has it', async ({ system }) => {
  const almaz = await system.signInAsAdministrator();
  const bekele = await createUser(almaz, 'bekele', [{ role: 'auditor' }]);
  const chaltu = await createUser(almaz, 'chaltu');
  const [grant] = (await almaz.get(`/api/users/${bekele.id}`)).body.grants;

  const others = await almaz.delete(`/api/users/${chaltu.id}/grants/${grant.id}`);
  const first = await almaz.delete(`/api/users/${bekele.id}/grants/${grant.id}`);
  const second = await almaz.delete(`/api/users/${bekele.id}/grants/${grant.id}`);

  expect(others.body.code).toBe('identity.grant_not_found');
  expect([others.status, first.status, second.status]).toEqual([404, 204, 404]);
});

test('the system always keeps a System Administrator whose role has no end', async ({ system }) => {
  const almaz = await system.signInAsAdministrator();
  const { items } = (await almaz.get('/api/users')).body;
  const [{ id, grants }] = items;
  // Neither of these could take over for good.
  await createUser(almaz, 'bekele', [{ role: 'system_administrator', endsOn: '2027-01-31' }]);
  await createUser(almaz, 'chaltu', [{ role: 'system_administrator', startsOn: '2027-01-01' }]);

  for (const refused of [
    await almaz.patch(`/api/users/${id}`, { active: false }),
    await almaz.delete(`/api/users/${id}/grants/${grants[0].id}`),
  ]) {
    expect(refused.status).toBe(409);
    expect(refused.body.code).toBe('identity.last_administrator');
  }
  expect((await almaz.get('/api/session')).status).toBe(200);
});

test('two System Administrators who deactivate each other at once do not both succeed', async ({
  system,
}) => {
  const almaz = await system.signInAsAdministrator();
  const almazId = (await almaz.get('/api/session')).body.user.id;
  const { id: bekeleId, credentials } = await createUser(almaz, 'bekele', [
    { role: 'system_administrator' },
  ]);
  const bekele = await system.signIn(credentials);

  const answers = await whileChangesWait(system, 2, () => [
    almaz.patch(`/api/users/${bekeleId}`, { active: false }),
    bekele.patch(`/api/users/${almazId}`, { active: false }),
  ]);

  expect(answers.map(({ status }) => status).sort()).toEqual([200, 409]);
});

test('signing in while the account is being deactivated opens nothing', async ({ system }) => {
  const almaz = await system.signInAsAdministrator();
  const { id, credentials } = await createUser(almaz, 'bekele');
  const bekele = system.client();

  // Checking the password takes long enough for the deactivation to come in between.
  await Promise.all([
    bekele.post('/api/session', credentials),
    almaz.patch(`/api/users/${id}`, { active: false }),
  ]);

  expect((await bekele.get('/api/session')).status).toBe(401);
});

test('only a System Administrator can manage users', async ({ system }) => {
  const officer = await signInWith(
    system,
    { role: 'records_officer' },
    { role: 'hr_officer' },
    { role: 'hr_head' },
    { role: 'attendance_operator' },
    { role: 'section_head', sectionId: YOUTH },
    { role: 'auditor' },
  );
  const { id } = (await officer.get('/api/session')).body.user;

  for (const { status, body } of [
    await officer.get('/api/users'),
    await officer.get(`/api/users/${id}`),
    await officer.post('/api/users', BEKELE),
    await officer.patch(`/api/users/${id}`, { active: true }),
    await officer.post(`/api/users/${id}/grants`, { role: 'system_administrator' }),
    await officer.delete(`/api/users/${id}/grants/${id}`),
  ]) {
    expect(status).toBe(403);
    expect(body.code).toBe('app.no_access');
  }
  expect((await system.client().get('/api/users')).status).toBe(401);
});
