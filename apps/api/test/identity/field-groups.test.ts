import { afterAll, beforeAll, expect, test, vi } from 'vitest';
import { auditEntries } from '../support/audit.ts';
import { ExampleModule, HANA, MARTA, YONAS } from '../support/example-module.ts';
import { startTestSystem, type TestSystem } from '../support/system.ts';
import { signInWith, YOUTH } from '../support/users.ts';

let system: TestSystem;
beforeAll(async () => {
  system = await startTestSystem({ modules: [ExampleModule] });
});
afterAll(() => system.stop());

const basic = { id: YONAS.id, name: 'Yonas', family: [{ name: 'Sara' }] };
const personal = {
  ...basic,
  phone: '+251900000000',
  family: [{ name: 'Sara', phone: '+251900000001' }],
};
const everything = { ...personal, spiritual: { confessor: 'Abba Example' } };

test.each([
  { role: 'system_administrator' as const, sees: basic },
  { role: 'records_officer' as const, sees: personal },
  { role: 'hr_officer' as const, sees: everything },
  { role: 'hr_head' as const, sees: everything },
  { role: 'section_head' as const, sectionId: YOUTH, sees: personal },
])('$role gets only the field groups of the access table', async ({ sees, ...grant }) => {
  const browser = await signInWith(system, grant);

  const { status, body } = await browser.get(`/api/example-people/${YONAS.id}`);

  expect(status).toBe(200);
  expect(body).toEqual(sees);
});

test('a Section Head lists and opens only people of that Section', async () => {
  const browser = await signInWith(system, { role: 'section_head', sectionId: YOUTH });

  expect((await browser.get('/api/example-people')).body.items).toEqual([personal]);
  for (const person of [HANA, MARTA]) {
    const { status, body } = await browser.get(`/api/example-people/${person.id}`);
    expect(status).toBe(403);
    expect(body.code).toBe('app.no_access');
  }
});

test('a field group opened in one Section stays closed in the others', async () => {
  const browser = await signInWith(
    system,
    { role: 'system_administrator' },
    { role: 'section_head', sectionId: YOUTH },
  );

  const { items } = (await browser.get('/api/example-people')).body;

  const phones = items.map(({ name, phone }: typeof HANA) => [name, phone]);
  expect(phones).toEqual([
    ['Hana', undefined],
    ['Yonas', '+251900000000'],
    ['Marta', undefined],
  ]);
});

test('a refusal from inside a module names the person in the audit trail', async () => {
  const browser = await signInWith(system, { role: 'section_head', sectionId: YOUTH });
  const { user } = (await browser.get('/api/session')).body;

  await browser.get(`/api/example-people/${HANA.id}?phone=0900000000`);

  const entry = (await auditEntries(system, 'identity.access_refused')).at(-1);
  expect(entry).toMatchObject({
    actor_id: user.id,
    actor_username: user.username,
    person_id: HANA.id,
    details: {
      method: 'GET',
      path: `/api/example-people/${HANA.id}`,
      needed: ['basic_details.view'],
    },
  });
});

test('a view of sensitive details is logged although the request only reads', async () => {
  const head = await signInWith(system, { role: 'hr_head' });
  const { user } = (await head.get('/api/session')).body;
  const officer = await signInWith(system, { role: 'records_officer' });

  await head.get(`/api/example-people/${YONAS.id}`);
  await officer.get(`/api/example-people/${YONAS.id}`);

  const entry = (await auditEntries(system, 'example.spiritual_details_viewed')).at(-1);
  expect(entry).toMatchObject({
    actor_id: user.id,
    record_type: 'example.person',
    record_id: YONAS.id,
    person_id: YONAS.id,
  });
});

test('mistakes of a module fail instead of opening or losing something', async () => {
  const officer = await signInWith(system, { role: 'hr_officer' });
  // Nest logs the errors that this test causes on purpose.
  const errors = vi.spyOn(process.stderr, 'write').mockReturnValue(true);

  const withoutSection = await officer.get('/api/example-people/mistakes/no-section');
  const withoutTransaction = await officer.post('/api/example-people/mistakes/no-transaction');
  const withoutAccess = await officer.get('/api/example-people/mistakes/no-access-stated');
  errors.mockRestore();

  expect(withoutSection.status).toBe(500);
  expect(withoutTransaction.status).toBe(500);
  expect(withoutAccess.status).toBe(500);
  expect(await auditEntries(system, 'example.person_changed')).toEqual([]);
});
