import type { Role } from '@wbssms/shared/identity';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { auditEntries } from '../support/audit.ts';
import { bornOn, HANA, moveToSection, register, YONAS } from '../support/people.ts';
import { JUNIORS } from '../support/settings.ts';
import { startTestSystem, type TestSystem } from '../support/system.ts';
import { test as testAlone } from '../support/test.ts';
import { CHILDREN, signInWith, YOUTH } from '../support/users.ts';

/** What each role reaches on the routes about people. */

const refused = [403, 'app.no_access'];
const basic = [
  ...['category', 'fatherName', 'givenName', 'grandfatherName', 'id', 'isLearner'],
  ...['memberNumber', 'sectionId', 'status'],
];
const personal = [...basic, 'contact', 'missing', 'personal', 'work'].sort();

describe('each role', () => {
  let system: TestSystem;
  let hana: string;
  let yonas: string;
  let marta: string;
  beforeAll(async () => {
    system = await startTestSystem();
    const officer = await signInWith(system, { role: 'records_officer' });
    hana = await register(officer, HANA);
    yonas = await register(officer, YONAS);
    // Too young for any Section.
    marta = await register(officer, { ...bornOn(HANA, '2025-01-01'), givenName: 'Marta' });
  });
  afterAll(() => system.stop());

  const signInAs = (role: Role, sectionId?: string) =>
    signInWith(system, { role, ...(sectionId && { sectionId }) });

  test.each([
    { role: 'system_administrator' as const, sees: basic, logged: 0, registers: false },
    { role: 'records_officer' as const, sees: personal, logged: 1, registers: true },
    { role: 'hr_officer' as const, sees: personal, logged: 1, registers: true },
    { role: 'hr_head' as const, sees: personal, logged: 1, registers: false },
  ])('$role sees everyone', async ({ role, sees, logged, registers }) => {
    const browser = await signInAs(role);
    const views = async () =>
      (await auditEntries(system, 'people.child_details_viewed')).filter(
        ({ person_id }) => person_id === hana,
      ).length;
    const viewsBefore = await views();

    const { items, total } = (await browser.get('/api/people')).body;
    expect(items.map(({ id }: { id: string }) => id)).toEqual(
      expect.arrayContaining([hana, marta, yonas]),
    );
    expect(total).toBeGreaterThanOrEqual(3);
    // The list has only the basic details, and whether others are missing for who may see those.
    const listed = sees === basic ? basic : [...basic, 'isIncomplete'].sort();
    for (const item of items) expect(Object.keys(item).sort()).toEqual(listed);
    expect(await views()).toBe(viewsBefore);

    for (const id of [hana, yonas, marta]) {
      const { status, body } = await browser.get(`/api/people/${id}`);
      expect(status).toBe(200);
      expect(Object.keys(body).sort()).toEqual(sees);
    }
    expect(await views()).toBe(viewsBefore + logged);

    const attempt = await browser.post('/api/people', { ...YONAS, givenName: 'Abel' });
    expect(attempt.status).toBe(registers ? 201 : 403);
  });

  test.each(['attendance_operator', 'auditor'] as const)('%s sees nobody', async (role) => {
    const browser = await signInAs(role);

    for (const { status, body } of [
      await browser.get('/api/people'),
      await browser.get(`/api/people/${hana}`),
      await browser.post('/api/people', YONAS),
    ]) {
      expect([status, body.code]).toEqual(refused);
    }
  });

  test('a user without a role, and someone who is not signed in, see nobody', async () => {
    const nobody = await signInWith(system);
    expect((await nobody.get(`/api/people/${hana}`)).status).toBe(403);
    expect((await system.client().get('/api/people')).status).toBe(401);
    expect((await system.client().get(`/api/people/${hana}`)).status).toBe(401);
    expect((await system.client().post('/api/people', YONAS)).status).toBe(401);
  });

  test('section_head sees only the own Section, with personal details', async () => {
    const browser = await signInAs('section_head', CHILDREN);

    const { items, total } = (await browser.get('/api/people')).body;
    expect(items.map(({ givenName }: { givenName: string }) => givenName)).toEqual(['Hana']);
    expect(total).toBe(1);
    const { body } = await browser.get(`/api/people/${hana}`);
    expect(Object.keys(body).sort()).toEqual(personal);

    for (const id of [yonas, marta]) {
      const { status, body } = await browser.get(`/api/people/${id}`);
      expect([status, body.code]).toEqual(refused);
      expect((await auditEntries(system, 'identity.access_refused')).at(-1)).toMatchObject({
        person_id: id,
        details: { path: `/api/people/${id}`, needed: ['basic_details.view'] },
      });
    }
    expect((await browser.post('/api/people', HANA)).status).toBe(403);
  });

  test('an officer of one Section registers and sees people only there', async () => {
    const officer = await signInAs('records_officer', CHILDREN);

    const id = await register(officer, { ...HANA, givenName: 'Liya' });
    expect((await officer.get(`/api/people/${id}`)).body.contact.phones).toEqual(['+251922000001']);
    for (const other of [
      YONAS,
      { ...HANA, sectionId: JUNIORS },
      bornOn(HANA, '2025-01-01'), // In no Section, which only the whole school covers.
    ]) {
      const { status, body } = await officer.post('/api/people', other);
      expect([status, body.code]).toEqual(refused);
    }
    expect((await officer.get(`/api/people/${yonas}`)).status).toBe(403);
  });

  test('personal details open in one Section stay closed in the others', async () => {
    const browser = await signInWith(
      system,
      { role: 'system_administrator' },
      { role: 'section_head', sectionId: YOUTH },
    );

    expect(Object.keys((await browser.get(`/api/people/${yonas}`)).body).sort()).toEqual(personal);
    expect(Object.keys((await browser.get(`/api/people/${hana}`)).body).sort()).toEqual(basic);
  });

  test('an unknown person is not found', async () => {
    const browser = await signInAs('hr_head');
    const { status, body } = await browser.get(`/api/people/${crypto.randomUUID()}`);
    expect([status, body.code]).toEqual([404, 'people.person_not_found']);
    expect((await browser.get('/api/people/someone')).status).toBe(400);
  });
});

testAlone(
  'a person who changes Section moves from one Section Head to the other on that day',
  async ({ system }) => {
    const officer = await signInWith(system, { role: 'records_officer' });
    const hana = await register(officer, HANA);
    await moveToSection(system, hana, JUNIORS, '2026-12-25');
    const reach = async (sectionId: string) => {
      const head = await signInWith(system, { role: 'section_head', sectionId });
      const listed = (await head.get('/api/people')).body.total;
      return [listed, (await head.get(`/api/people/${hana}`)).status];
    };

    system.clock.set('2026-12-24T20:59:00Z');
    expect([await reach(CHILDREN), await reach(JUNIORS)]).toEqual([
      [1, 200],
      [0, 403],
    ]);
    // Midnight in Addis Ababa.
    system.clock.set('2026-12-24T21:00:00Z');
    expect([await reach(CHILDREN), await reach(JUNIORS)]).toEqual([
      [0, 403],
      [1, 200],
    ]);
  },
);

testAlone(
  'a view is logged until the 18th Ethiopian birthday, and names who looked',
  async ({ system }) => {
    const officer = await signInWith(system, { role: 'hr_officer' });
    // 12 Tahsas 2001, so 18 on 12 Tahsas 2019: 21 December 2026.
    const id = await register(officer, bornOn(HANA, '2008-12-21'));
    const viewer = await signInWith(system, { role: 'hr_head' });
    const viewAt = async (now: string) => {
      system.clock.set(now);
      expect((await viewer.get(`/api/people/${id}`)).status).toBe(200);
      return auditEntries(system, 'people.child_details_viewed');
    };

    const entries = await viewAt('2026-12-20T20:59:00Z');
    expect(entries).toHaveLength(1);
    expect(entries[0]).toMatchObject({
      actor_id: (await viewer.get('/api/session')).body.user.id,
      record_type: 'people.person',
      record_id: id,
      person_id: id,
      changes: {},
      details: {},
    });
    expect(await viewAt('2026-12-20T21:00:00Z')).toHaveLength(1);
  },
);
