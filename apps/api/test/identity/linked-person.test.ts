import type { Role } from '@wbssms/shared/identity';
import { expect } from 'vitest';
import { auditEntries } from '../support/audit.ts';
import { PERMANENT_FORM, registerMember } from '../support/membership.ts';
import { HANA, register, YONAS } from '../support/people.ts';
import { test } from '../support/test.ts';
import { CHILDREN, createUser, signInWith, YOUTH } from '../support/users.ts';

/** Which Person a user is, so that the system knows when someone acts on their own record. */

test('a System Administrator links an account to a Person, corrects it and takes it away', async ({
  system,
}) => {
  const almaz = await system.signInAsAdministrator();
  const officer = await signInWith(system, { role: 'records_officer' });
  const yonas = await registerMember(officer, YONAS, PERMANENT_FORM);
  const hana = await register(officer, HANA);
  const { id } = await createUser(almaz, 'yonas');
  const link = `/api/users/${id}/person`;
  expect((await almaz.get(`/api/users/${id}`)).body.person).toBeNull();

  const linked = await almaz.put(link, { personId: yonas.id });

  const { givenName, fatherName, grandfatherName } = YONAS;
  const person = {
    ...{ id: yonas.id, givenName, fatherName, grandfatherName },
    memberNumber: yonas.memberNumber,
  };
  expect(linked.status).toBe(200);
  expect(linked.body).toMatchObject({ id, username: 'yonas', person });
  const { items } = (await almaz.get('/api/users')).body;
  expect(items.find((user: { id: string }) => user.id === id).person).toEqual(person);

  expect((await almaz.put(link, { personId: hana })).body.person).toMatchObject({ id: hana });
  // Again the same changes nothing, and is not logged.
  expect((await almaz.put(link, { personId: hana })).status).toBe(200);
  expect((await almaz.put(link, { personId: null })).body.person).toBeNull();

  const logged = (await auditEntries(system)).filter(({ action }) =>
    action.startsWith('identity.person_'),
  );
  expect(logged.map((entry) => [entry.action, entry.record_id, entry.person_id])).toEqual([
    ['identity.person_linked', id, yonas.id],
    ['identity.person_unlinked', id, yonas.id],
    ['identity.person_linked', id, hana],
    ['identity.person_unlinked', id, hana],
  ]);
});

test('the log tells the links of HR Heads apart', async ({ system }) => {
  const almaz = await system.signInAsAdministrator();
  const officer = await signInWith(system, { role: 'records_officer' });
  const yonas = await register(officer, YONAS);
  const hana = await register(officer, HANA);
  const grants = [
    { role: 'hr_head' },
    { role: 'hr_head', sectionId: CHILDREN, startsOn: '2027-01-10' },
    { role: 'hr_head', endsOn: '2026-12-20' },
    { role: 'hr_officer' },
  ] as const;

  for (const [index, grant] of grants.entries()) {
    const { id } = await createUser(almaz, `user-${index}`, [grant]);
    if (index === 2) system.clock.advance({ days: 1 });
    for (const personId of [yonas, hana, null]) {
      expect((await almaz.put(`/api/users/${id}/person`, { personId })).status).toBe(200);
    }
    const isHead = index < 2;
    const logged = (await auditEntries(system)).filter(({ record_id, action }) => {
      return record_id === id && action.endsWith('linked');
    });
    expect(logged.map((entry) => [entry.action, entry.actor_username, entry.person_id])).toEqual(
      [
        ['linked', yonas],
        ['unlinked', yonas],
        ['linked', hana],
        ['unlinked', hana],
      ].map(([what, person]) => [
        `identity.${isHead ? 'hr_head' : 'person'}_${what}`,
        ...['almaz', person],
      ]),
    );
  }
});

test('one Person may have several accounts', async ({ system }) => {
  const almaz = await system.signInAsAdministrator();
  const officer = await signInWith(system, { role: 'records_officer' });
  const yonas = await register(officer, YONAS);

  for (const username of ['yonas', 'yonas.old']) {
    const { id } = await createUser(almaz, username);
    expect((await almaz.put(`/api/users/${id}/person`, { personId: yonas })).status).toBe(200);
  }
});

test('nobody says of themselves who they are', async ({ system }) => {
  const almaz = await system.signInAsAdministrator();
  const officer = await signInWith(system, { role: 'records_officer' });
  const yonas = await register(officer, YONAS);
  const { user } = (await almaz.get('/api/session')).body;

  for (const personId of [yonas, null]) {
    const { status, body } = await almaz.put(`/api/users/${user.id}/person`, { personId });
    expect([status, body.code]).toEqual([409, 'identity.own_link']);
  }
  const chaltu = await signInWith(system, { role: 'system_administrator' });
  expect((await chaltu.put(`/api/users/${user.id}/person`, { personId: yonas })).status).toBe(200);
});

test('an unknown person or user is not found', async ({ system }) => {
  const almaz = await system.signInAsAdministrator();
  const officer = await signInWith(system, { role: 'records_officer' });
  const yonas = await register(officer, YONAS);
  const { id } = await createUser(almaz, 'yonas');
  const nobody = crypto.randomUUID();

  const person = await almaz.put(`/api/users/${id}/person`, { personId: nobody });
  expect([person.status, person.body.code]).toEqual([404, 'people.person_not_found']);
  const user = await almaz.put(`/api/users/${nobody}/person`, { personId: yonas });
  expect([user.status, user.body.code]).toEqual([404, 'identity.user_not_found']);
});

test('a System Administrator finds the Person by name, with basic details only', async ({
  system,
}) => {
  const almaz = await system.signInAsAdministrator();
  const officer = await signInWith(system, { role: 'records_officer' });
  await register(officer, HANA);
  const yonas = await registerMember(officer, YONAS, PERMANENT_FORM);

  const { status, body } = await almaz.post('/api/linkable-people/search', { name: 'tesf YON' });

  expect(status).toBe(200);
  expect(body.items).toEqual([
    {
      id: yonas.id,
      ...{ givenName: 'Yonas', fatherName: 'Tesfaye', grandfatherName: 'Bekele' },
      ...{ memberNumber: 'Y190001', category: 'regular', status: 'active' },
      ...{ sectionId: YOUTH, isLearner: false, isFormerLearner: false },
    },
  ]);
  // The guardian of Hana, who is on record only for her, may have an account too.
  const { items } = (await almaz.post('/api/linkable-people/search', { name: 'sara' })).body;
  expect(items).toMatchObject([{ givenName: 'Sara', isLearner: false }]);
});

test('nobody else links accounts', async ({ system }) => {
  const officer = await signInWith(system, { role: 'records_officer' });
  const yonas = await register(officer, YONAS);
  const { id } = await createUser(await system.signInAsAdministrator(), 'yonas');
  const others: { role: Role; sectionId?: string }[] = [
    { role: 'records_officer' },
    { role: 'hr_officer' },
    { role: 'hr_head' },
    { role: 'attendance_operator' },
    { role: 'section_head', sectionId: CHILDREN },
    { role: 'auditor' },
  ];
  for (const grant of others) {
    const browser = await signInWith(system, grant);
    for (const { status, body } of [
      await browser.put(`/api/users/${id}/person`, { personId: yonas }),
      await browser.post('/api/linkable-people/search', { name: 'yonas' }),
    ]) {
      expect([grant.role, status, body.code]).toEqual([grant.role, 403, 'app.no_access']);
    }
  }
});
