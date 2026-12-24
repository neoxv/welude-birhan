import type { Role } from '@wbssms/shared/identity';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { auditEntries } from '../support/audit.ts';
import type { TestClient } from '../support/client.ts';
import { signInAsHrHead } from '../support/decisions.ts';
import { registerWithGuardian } from '../support/family.ts';
import { PERMANENT_FORM, registerMember } from '../support/membership.ts';
import { compare, comparisonOf, join, merge, pairsFor } from '../support/merging.ts';
import { HANA, register, YONAS } from '../support/people.ts';
import { startTestSystem, type TestSystem } from '../support/system.ts';
import { CHILDREN, signInWith, YOUTH } from '../support/users.ts';

/** Who may compare and join records, and what the log says about it. */

let system: TestSystem;
let officer: TestClient;
beforeAll(async () => {
  system = await startTestSystem();
  officer = await signInWith(system, { role: 'records_officer' });
});
afterAll(() => system.stop());

const twice = async (person: object = YONAS) => ({
  kept: await register(officer, person),
  merged: await register(officer, person),
});
const notDuplicate = (browser: TestClient, one: string, other: string) =>
  browser.post('/api/duplicate-pairs/not-duplicate', { one, other });

test.each<Role>([
  'system_administrator',
  'hr_officer',
  'attendance_operator',
  'section_head',
  'auditor',
])('%s can neither compare nor join records', async (role) => {
  const browser = await signInWith(system, {
    role,
    ...(role === 'section_head' && { sectionId: YOUTH }),
  });
  const { kept, merged } = await twice();
  const { state } = await comparisonOf(officer, kept, merged);
  expect((await browser.get('/api/duplicate-pairs')).status).toBe(403);
  expect((await compare(browser, kept, merged)).status).toBe(403);
  expect((await merge(browser, { kept, merged }, { state })).status).toBe(403);
  expect((await notDuplicate(browser, kept, merged)).status).toBe(403);
});

test('an HR Head compares but does not join', async () => {
  const head = await signInAsHrHead(system);
  const { kept, merged } = await twice();
  const { state, mayJoin, sides } = await comparisonOf(head, kept, merged);
  expect(mayJoin).toBe(false);
  expect(sides[0].details).toBeDefined();
  expect((await merge(head, { kept, merged }, { state })).status).toBe(403);
  expect((await notDuplicate(head, kept, merged)).status).toBe(403);
});

describe('a Records Officer of one Section', () => {
  let limited: TestClient;
  beforeAll(async () => {
    limited = await signInWith(system, { role: 'records_officer', sectionId: YOUTH });
  });

  test('joins two people of that Section', async () => {
    const pair = await twice();
    await join(limited, pair);
    expect((await officer.get(`/api/people/${pair.merged}`)).body.id).toBe(pair.kept);
    // With the access to the one who is kept.
    expect((await limited.get(`/api/people/${pair.merged}`)).body.id).toBe(pair.kept);
  });

  test('cannot compare with someone else, and does not learn whether there is anyone', async () => {
    const yonas = await register(officer, YONAS);
    const { child } = await registerWithGuardian(officer, HANA);
    const existing = await compare(limited, yonas, child);
    const nobody = await compare(limited, yonas, crypto.randomUUID());
    expect(existing.status).toBe(403);
    expect(existing.body).toEqual(nobody.body);
    expect((await merge(limited, { kept: yonas, merged: child }, { state: 'any' })).status).toBe(
      403,
    );
  });

  test('is not told of pairs with someone else', async () => {
    const alike = { ...HANA, givenName: 'Selam', contact: { phones: ['0912 12 12 12'] } };
    const one = await register(officer, { ...alike, sectionId: YOUTH });
    const other = await register(officer, { ...alike, givenName: 'Betty', sectionId: CHILDREN });
    const { version } = (await officer.get(`/api/people/${other}/details`)).body;
    await officer.patch(`/api/people/${other}/details`, {
      ...{ version, reason: 'Misheard', changes: { givenName: 'Selam' } },
    });
    const has = async (browser: TestClient) =>
      (await pairsFor(browser)).some(({ people }) => people.some(({ id }) => id === one));

    expect(await has(officer)).toBe(true);
    expect(await has(limited)).toBe(false);
    expect((await notDuplicate(officer, one, other)).status).toBe(204);
    expect(await has(officer)).toBe(false);
    expect((await comparisonOf(officer, one, other)).isDecidedNotDuplicate).toBe(true);
    expect((await notDuplicate(officer, other, one)).status).toBe(204);
  });
});

test('seeing a child side by side is logged, for each of the two', async () => {
  const { kept, merged } = await twice(HANA);
  const viewed = async () =>
    (await auditEntries(system, 'people.child_details_viewed')).map(({ person_id }) => person_id);
  const before = (await viewed()).length;
  await comparisonOf(officer, kept, merged);
  expect((await viewed()).slice(before).sort()).toEqual([kept, merged].sort());
});

test('the log finds both records by the person, and by either Member Number', async () => {
  const auditor = await signInWith(system, { role: 'auditor' });
  const one = await registerMember(officer, YONAS, PERMANENT_FORM);
  const other = await registerMember(officer, YONAS, PERMANENT_FORM);
  await join(officer, { kept: one.id, merged: other.id });

  const actions = async (person: string) => {
    const { items } = (await auditor.get(`/api/audit-log/entries?person=${person}`)).body;
    return items.map(({ action }: { action: string }) => action);
  };
  const all = await actions(one.id);
  expect(all).toEqual(expect.arrayContaining(['merging.kept', 'merging.merged']));
  expect(all.filter((action: string) => action === 'people.learner_registered')).toHaveLength(2);
  for (const person of [other.id, one.memberNumber, other.memberNumber]) {
    expect(await actions(person)).toEqual(all);
  }
  const [entry] = await auditEntries(system, 'merging.merged').then((all) => all.slice(-1));
  expect(entry).toMatchObject({ person_id: other.id, details: { with: one.id }, changes: {} });
});

test('nobody is joined with themselves, or with nobody', async () => {
  const id = await register(officer, YONAS);
  expect((await compare(officer, id, id)).status).toBe(400);
  expect((await compare(officer, id, crypto.randomUUID())).status).toBe(404);
  const { status } = await merge(officer, { kept: id, merged: id }, { state: 'any' });
  expect(status).toBe(400);
});
