import type { Role } from '@wbssms/shared/identity';
import { expect } from 'vitest';
import { auditEntries } from '../support/audit.ts';
import { edit, editSpiritual, historyOf } from '../support/editing.ts';
import { registerWithGuardian } from '../support/family.ts';
import { HANA, moveToSection, register, YONAS } from '../support/people.ts';
import { queryAsOwner } from '../support/postgres.ts';
import { JUNIORS } from '../support/settings.ts';
import type { TestSystem } from '../support/system.ts';
import { test } from '../support/test.ts';
import { CHILDREN, signInWith, YOUTH } from '../support/users.ts';

type Change = { field: string; old: unknown; new: unknown };
type Entry = { names: Change[]; personal?: Change[]; reason?: string | null };

const signInAs = (system: TestSystem, role: Role, sectionId?: string) =>
  signInWith(system, { role, ...(sectionId && { sectionId }) });

test('the latest change comes first, and one that filled a gap has no reason', async ({
  system,
}) => {
  const [records, hr] = [
    await signInAs(system, 'records_officer'),
    await signInAs(system, 'hr_officer'),
  ];
  const id = await register(records, YONAS);
  await edit(records, id, { kebele: '7' }, null);
  await edit(hr, id, { kebele: '8' }, 'He has moved');
  await edit(records, id, { kebele: null }, 'He has moved again');

  const items = await historyOf(records, id);

  const usernames = [];
  for (const browser of [records, hr, records]) {
    usernames.push((await browser.get('/api/session')).body.user.username);
  }
  expect(items.map(({ username }: { username: string }) => username)).toEqual(usernames);
  expect(items.map(({ reason }: Entry) => reason)).toEqual([
    'He has moved again',
    'He has moved',
    null,
  ]);
  expect(items.map(({ personal }: Entry) => personal)).toEqual([
    [{ field: 'kebele', old: '8', new: null }],
    [{ field: 'kebele', old: '7', new: '8' }],
    [{ field: 'kebele', old: null, new: '7' }],
  ]);
});

test('each role sees the changes of what it may see, and no sign of the others', async ({
  system,
}) => {
  const officer = await signInAs(system, 'hr_officer');
  const id = await register(officer, HANA);
  await edit(officer, id, { phones: ['0944000001'] }, 'Her aunt in Adama called');
  await edit(officer, id, { givenName: 'Hanna', kebele: '7' }, 'She now lives with her aunt');
  await editSpiritual(officer, id, { confessorFather: 'Abba Tesfa' }, null);
  await edit(officer, id, { fatherName: 'Dawitt' }, 'Spelled like that by the aunt');
  const fields = (changes: Change[] | undefined) => changes?.map(({ field }) => field);

  for (const role of ['records_officer', 'hr_officer', 'hr_head', 'section_head'] as const) {
    const viewer = await signInAs(system, role, role === 'section_head' ? CHILDREN : undefined);
    const items = await historyOf(viewer, id);
    expect(
      items.map(({ names, personal, reason }: Entry) => [fields(names), fields(personal), reason]),
      role,
    ).toEqual([
      [['fatherName'], [], 'Spelled like that by the aunt'],
      [['givenName'], ['kebele'], 'She now lives with her aunt'],
      [[], ['phones'], 'Her aunt in Adama called'],
    ]);
    expect(JSON.stringify(items), role).not.toMatch(/spiritual|confessor|Abba/i);
  }

  // Of the basic details only the names, and of the change in between not that there was one. A
  // reason can be about more than the name, so there is none at all.
  const administrator = await signInAs(system, 'system_administrator');
  const items = await historyOf(administrator, id);
  expect(items).toEqual([
    {
      id: expect.any(String),
      changedAt: '2026-12-20T09:00:00.000Z',
      username: expect.any(String),
      isOfOther: false,
      names: [{ field: 'fatherName', old: 'Dawit', new: 'Dawitt' }],
    },
    {
      id: expect.any(String),
      changedAt: '2026-12-20T09:00:00.000Z',
      username: expect.any(String),
      isOfOther: false,
      names: [{ field: 'givenName', old: 'Hana', new: 'Hanna' }],
    },
  ]);

  for (const role of ['attendance_operator', 'auditor'] as const) {
    const viewer = await signInAs(system, role);
    const { status, body } = await viewer.get(`/api/people/${id}/history`);
    expect([status, body.code], role).toEqual([403, 'app.no_access']);
  }
  expect((await system.client().get(`/api/people/${id}/history`)).status).toBe(401);
});

test('a Section Head sees the history only of who is in their Section today', async ({
  system,
}) => {
  const officer = await signInAs(system, 'records_officer');
  const id = await register(officer, HANA);
  await edit(officer, id, { kebele: '7' });
  const [before, after] = [
    await signInAs(system, 'section_head', CHILDREN),
    await signInAs(system, 'section_head', JUNIORS),
  ];
  const statuses = async () => [
    (await before.get(`/api/people/${id}/history`)).status,
    (await after.get(`/api/people/${id}/history`)).status,
  ];

  expect(await statuses()).toEqual([200, 403]);
  await moveToSection(system, id, JUNIORS, '2026-12-20');
  expect(await statuses()).toEqual([403, 200]);

  const elsewhere = await signInAs(system, 'section_head', YOUTH);
  const { status, body } = await elsewhere.get(`/api/people/${crypto.randomUUID()}/history`);
  expect([status, body.code]).toEqual([403, 'app.no_access']);
  const unknown = await officer.get(`/api/people/${crypto.randomUUID()}/history`);
  expect([unknown.status, unknown.body.code]).toEqual([404, 'people.person_not_found']);
});

test('seeing past details of a child or of a guardian is logged as a view', async ({ system }) => {
  const officer = await signInAs(system, 'records_officer');
  const { child, guardian } = await registerWithGuardian(officer, HANA);
  const views = async () => [
    (await auditEntries(system, 'people.child_details_viewed')).length,
    (await auditEntries(system, 'family.guardian_viewed')).length,
  ];
  const seen = async (id: string, role: Role = 'hr_head') => {
    const viewer = await signInAs(system, role);
    const [children, guardians] = await views();
    await viewer.get(`/api/people/${id}/history`);
    return (await views()).map((count, index) => count - [children!, guardians!][index]!);
  };

  // Without any change, nothing is seen.
  expect(await seen(child)).toEqual([0, 0]);
  await edit(officer, child, { givenName: 'Hanna' });
  await edit(officer, guardian, { phones: ['0944000001'] });
  expect(await seen(child)).toEqual([1, 0]);
  expect(await seen(guardian)).toEqual([0, 1]);
  expect(await seen(child, 'system_administrator')).toEqual([0, 0]);
});

test('nobody can alter the history through the application', async ({ system }) => {
  const rights = await queryAsOwner(
    system.database,
    `SELECT table_name, string_agg(privilege_type, ', ' ORDER BY privilege_type) AS rights
     FROM information_schema.role_table_grants
     WHERE grantee = 'wbssms_app' AND table_name IN ('detail_change', 'spiritual_change')
     GROUP BY table_name ORDER BY table_name`,
  );

  expect(rights).toEqual([
    { table_name: 'detail_change', rights: 'INSERT, SELECT' },
    { table_name: 'spiritual_change', rights: 'INSERT, SELECT' },
  ]);
});
