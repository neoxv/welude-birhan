import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { auditEntries } from '../support/audit.ts';
import type { TestClient } from '../support/client.ts';
import { ExampleModule, HANA, YONAS } from '../support/example-module.ts';
import { queryAsOwner } from '../support/postgres.ts';
import { startTestSystem, type TestSystem } from '../support/system.ts';
import { test as testWithSystem } from '../support/test.ts';
import { createUser, signInWith, type TestUser, YOUTH } from '../support/users.ts';

/**
 * What happened, by the time in Addis Ababa. The searches below only read, so they share it.
 *
 * - 20 December, 12:00: the system creates almaz. She signs in and adds the auditor.
 * - 21 December, 23:59: almaz adds bekele as HR Head for the Youth Section.
 * - 22 December, 00:00: bekele signs in, and looks at the spiritual details of Yonas.
 * - 22 December, 23:59: bekele is refused the details of Hana, who is in another Section.
 * - 23 December, 00:00: someone tries to sign in as bekele, and fails.
 */
let system: TestSystem;
let auditor: TestClient;
let almazId: string;
let bekele: TestUser;

beforeAll(async () => {
  system = await startTestSystem({ modules: [ExampleModule] });
  // The people of the example are not in the register, so their numbers cannot come from a Form.
  await queryAsOwner(
    system.database,
    `INSERT INTO membership.membership (id, person_id, joined_on, member_number) VALUES
       (gen_random_uuid(), '${HANA.id}', '2026-12-20', 'C190001'),
       (gen_random_uuid(), '${YONAS.id}', '2026-12-20', 'Y190002')`,
  );
  const almaz = await system.signInAsAdministrator();
  almazId = (await almaz.get('/api/session')).body.user.id;
  const dawit = await createUser(almaz, 'dawit', [{ role: 'auditor' }]);

  system.clock.set('2026-12-21T20:59:59.999Z');
  bekele = await createUser(almaz, 'bekele', [{ role: 'hr_head', sectionId: YOUTH }]);

  system.clock.set('2026-12-21T21:00:00Z');
  const browser = await system.signIn(bekele.credentials);
  await browser.get(`/api/example-people/${YONAS.id}`);
  system.clock.set('2026-12-22T20:59:00Z');
  await browser.get(`/api/example-people/${HANA.id}`);

  system.clock.set('2026-12-22T21:00:00Z');
  await system.client().post('/api/session', { ...bekele.credentials, password: 'wrong' });

  system.clock.set('2026-12-24T09:00:00Z');
  auditor = await system.signIn(dawit.credentials);
});
afterAll(() => system.stop());

async function search(filters: Record<string, string> = {}) {
  const { status, body } = await auditor.get(
    `/api/audit-log/entries?${new URLSearchParams(filters)}`,
  );
  expect(status, JSON.stringify(body)).toBe(200);
  return body.items as {
    id: string;
    recordedAt: string;
    user: { id: string; username: string } | null;
    action: string;
    record: { type: string; id: string; name: string | null } | null;
    person: { id: string; memberNumber: string | null } | null;
  }[];
}
const actions = async (filters?: Record<string, string>) =>
  (await search(filters)).map(({ action }) => action);

describe('searching', () => {
  test('without filters, everything is listed, newest first', async () => {
    expect(await actions()).toEqual([
      'identity.signed_in',
      'identity.sign_in_failed',
      'identity.access_refused',
      'example.spiritual_details_viewed',
      'identity.signed_in',
      'identity.role_granted',
      'identity.account_created',
      'identity.role_granted',
      'identity.account_created',
      'identity.signed_in',
      'identity.first_administrator_created',
    ]);
  });

  test('each entry says who, when and what', async () => {
    const [, failed, refused, viewed] = await search();

    expect(viewed).toEqual({
      id: expect.any(String),
      recordedAt: '2026-12-21T21:00:00.000Z',
      user: { id: bekele.id, username: 'bekele' },
      action: 'example.spiritual_details_viewed',
      record: { type: 'example.person', id: YONAS.id, name: null },
      person: { id: YONAS.id, memberNumber: 'Y190002' },
    });
    expect(refused).toMatchObject({ record: null, person: { id: HANA.id } });
    expect(failed).toMatchObject({
      user: null,
      record: { type: 'identity.account', id: bekele.id, name: 'bekele' },
      person: null,
    });
  });

  test('by user, meaning who did it', async () => {
    expect(await actions({ userId: bekele.id })).toEqual([
      'identity.access_refused',
      'example.spiritual_details_viewed',
      'identity.signed_in',
    ]);
  });

  test('by person, with their id or their Member Number', async () => {
    expect(await actions({ person: YONAS.id })).toEqual(['example.spiritual_details_viewed']);
    expect(await actions({ person: 'C190001' })).toEqual(['identity.access_refused']);
  });

  test('by record type, record and action', async () => {
    expect(await actions({ recordType: 'example.person' })).toEqual([
      'example.spiritual_details_viewed',
    ]);
    expect(await actions({ recordId: bekele.id })).toEqual([
      'identity.sign_in_failed',
      'identity.signed_in',
      'identity.role_granted',
      'identity.account_created',
    ]);
    expect(await search({ action: 'identity.role_granted' })).toHaveLength(2);
  });

  test('by dates, which are whole days in Addis Ababa with both ends included', async () => {
    expect(await actions({ from: '2026-12-22', to: '2026-12-22' })).toEqual([
      'identity.access_refused',
      'example.spiritual_details_viewed',
      'identity.signed_in',
    ]);
    expect(await actions({ from: '2026-12-23' })).toEqual([
      'identity.signed_in',
      'identity.sign_in_failed',
    ]);
    expect(await actions({ to: '2026-12-20' })).toHaveLength(4);
    expect(await actions({ from: '1800-01-01', to: '2200-12-31' })).toHaveLength(11);
  });

  test('by everything at once, where an entry must match all of it', async () => {
    const all = {
      userId: bekele.id,
      person: 'Y190002',
      recordType: 'example.person',
      recordId: YONAS.id,
      action: 'example.spiritual_details_viewed',
      from: '2026-12-22',
      to: '2026-12-22',
    };
    expect(await search(all)).toHaveLength(1);

    for (const other of [
      { userId: almazId },
      { person: HANA.id },
      { recordType: 'identity.account' },
      { recordId: HANA.id },
      { action: 'identity.signed_in' },
      { from: '2026-12-23', to: '2026-12-24' },
      { from: '2026-12-20', to: '2026-12-21' },
    ]) {
      expect(await search({ ...all, ...other }), JSON.stringify(other)).toEqual([]);
    }
  });

  test('the filters offer the users, record types and actions that are in the log', async () => {
    const { status, body } = await auditor.get('/api/audit-log/filters');

    expect(status).toBe(200);
    expect(body).toEqual({
      users: [
        { id: almazId, username: 'almaz' },
        { id: bekele.id, username: 'bekele' },
        { id: expect.any(String), username: 'dawit' },
      ],
      recordTypes: ['example.person', 'identity.account'],
      actions: [
        'example.spiritual_details_viewed',
        'identity.access_refused',
        'identity.account_created',
        'identity.first_administrator_created',
        'identity.role_granted',
        'identity.sign_in_failed',
        'identity.signed_in',
      ],
    });
  });

  test.for([
    [{ user: 'bekele' }, 400, 'app.invalid_request'],
    [{ userId: 'bekele' }, 400, 'app.invalid_request'],
    [{ recordId: '\0' }, 400, 'app.invalid_request'],
    [{ from: '2026-02-30' }, 400, 'app.invalid_request'],
    [{ to: '0000-01-01' }, 400, 'app.invalid_request'],
    [{ from: '2026-12-23', to: '2026-12-22' }, 400, 'audit.ends_before_start'],
    [{ person: 'C190009' }, 404, 'audit.person_not_found'],
    [{ before: YONAS.id }, 404, 'audit.entry_not_found'],
  ] as const)(
    'a search that cannot be right is refused, not answered with nothing: %j',
    async ([filters, status, code]) => {
      const response = await auditor.get(
        `/api/audit-log/entries?${new URLSearchParams(filters as Record<string, string>)}`,
      );

      expect(response).toMatchObject({ status, body: { code } });
    },
  );
});

describe('opening an entry', () => {
  const open = async (action: string) => {
    const [entry] = await search({ action, recordId: bekele.id });
    const { status, body } = await auditor.get(`/api/audit-log/entries/${entry?.id}`);
    expect(status).toBe(200);
    expect(body).toMatchObject(entry!);
    return body;
  };

  test('shows the old and new values', async () => {
    expect(await open('identity.role_granted')).toMatchObject({
      changes: {
        role: { old: null, new: 'hr_head' },
        sectionId: { old: null, new: YOUTH },
        startsOn: { old: null, new: '2026-12-21' },
      },
      details: { grantId: expect.any(String) },
    });
    expect((await open('identity.sign_in_failed')).details).toEqual({ reason: 'wrong_password' });
  });

  test('shows of a sensitive value only that it changed', async () => {
    expect((await open('identity.account_created')).changes).toEqual({
      username: { old: null, new: 'bekele' },
      password: { sensitive: true },
    });
  });

  test('says when there is no such entry', async () => {
    expect(await auditor.get(`/api/audit-log/entries/${YONAS.id}`)).toMatchObject({
      status: 404,
      body: { code: 'audit.entry_not_found' },
    });
  });
});

describe('only Auditors open the log', () => {
  const paths = [
    '/api/audit-log/entries',
    '/api/audit-log/filters',
    `/api/audit-log/entries/${YONAS.id}`,
  ];

  test.for([
    'system_administrator',
    'records_officer',
    'hr_officer',
    'hr_head',
    'attendance_operator',
    'section_head',
  ] as const)('%s is refused, and that is logged', async (role) => {
    const browser = await signInWith(
      system,
      role === 'section_head' ? { role, sectionId: YOUTH } : { role },
    );
    const { id } = (await browser.get('/api/session')).body.user;

    for (const path of paths) {
      expect(await browser.get(path)).toMatchObject({
        status: 403,
        body: { code: 'app.no_access' },
      });
    }

    const refusals = await auditEntries(system, 'identity.access_refused');
    expect(refusals.filter(({ actor_id }) => actor_id === id)).toHaveLength(paths.length);
  });

  test('someone who has not signed in is refused', async () => {
    for (const path of paths) expect((await system.client().get(path)).status).toBe(401);
  });
});

testWithSystem(
  'pages follow each other without a gap or a repeat, also while entries are added',
  async ({ system }) => {
    const auditor = await signInWith(system, { role: 'auditor' });
    // All at the same time, so that only the order of writing tells them apart.
    for (let count = 0; count < 120; count++) await system.client().post('/api/session', wrong);
    const expected = (await auditEntries(system)).map(({ id }) => id).reverse();

    const seen: string[] = [];
    const sizes: number[] = [];
    let older: string | null = null;
    do {
      const { body } = await auditor.get(
        `/api/audit-log/entries${older ? `?before=${older}` : ''}`,
      );
      seen.push(...body.items.map(({ id }: { id: string }) => id));
      sizes.push(body.items.length);
      older = body.older;
      await system.client().post('/api/session', wrong);
    } while (older);

    expect(seen).toEqual(expected);
    expect(sizes).toEqual([50, 50, expected.length - 100]);
  },
);

testWithSystem('a full last page says that nothing follows', async ({ system }) => {
  const auditor = await signInWith(system, { role: 'auditor' });
  for (let count = 0; count < 50; count++) await system.client().post('/api/session', wrong);

  const { body } = await auditor.get('/api/audit-log/entries?action=identity.sign_in_failed');

  expect(body.items).toHaveLength(50);
  expect(body.older).toBeNull();
});

const wrong = { username: 'nobody', password: 'wrong' };
