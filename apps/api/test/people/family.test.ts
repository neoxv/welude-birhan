import type { Role } from '@wbssms/shared/identity';
import { expect } from 'vitest';
import { auditEntries, whileChangesWait } from '../support/audit.ts';
import type { TestClient } from '../support/client.ts';
import { readmission, record, signInAsHrHead, termination } from '../support/decisions.ts';
import { familyOf, guardedBy, registerWithGuardian, relationship, tie } from '../support/family.ts';
import { fileForm, FIRST_SEMESTER } from '../support/membership.ts';
import { answered, bornOn, HANA, notDuplicates, register, SARA, YONAS } from '../support/people.ts';
import { queryAsOwner } from '../support/postgres.ts';
import type { TestSystem } from '../support/system.ts';
import { test } from '../support/test.ts';
import { CHILDREN, signInWith, YOUTH } from '../support/users.ts';

type Shown = { givenName: string; isPrimaryGuardian: boolean; personId: string; id: string };
const names = (ties: Shown[]) => ties.map(({ givenName }) => givenName);
const views = async (system: TestSystem) =>
  (await auditEntries(system, 'family.guardian_viewed')).map(({ person_id }) => person_id);

test('parents, guardians, spouses and siblings are linked', async ({ system }) => {
  const officer = await signInWith(system, { role: 'hr_officer' });
  const { child: hana, guardian: sara } = await registerWithGuardian(officer, HANA);
  const abel = (await registerWithGuardian(officer, { ...HANA, givenName: 'Abel' })).child;
  const yonas = await register(officer, YONAS);

  expect((await tie(officer, hana, 'Sibling', abel)).status).toBe(204);
  expect((await tie(officer, hana, 'Parent', yonas)).status).toBe(204);
  expect((await tie(officer, sara, 'Spouse', yonas)).status).toBe(204);
  const added = await officer.post(`/api/people/${yonas}/family`, {
    relationshipId: await relationship(officer, 'Sibling'),
    relative: { kind: 'new', ...SARA, givenName: 'Liya', phones: [] },
  });
  expect(added.status).toBe(204);

  const ofHana = await familyOf(officer, hana);
  // The primary guardian comes first.
  expect(names(ofHana.relatives)).toEqual(['Sara', 'Abel', 'Yonas']);
  expect(ofHana.relatives.map(({ phones }: typeof SARA) => phones)).toEqual([
    ['+251933000001'],
    null,
    ['+251911234567'],
  ]);
  expect(ofHana.dependants).toEqual([]);
  // Siblings and spouses are that both ways; a parent is not.
  expect(names((await familyOf(officer, abel)).relatives)).toEqual(['Sara', 'Hana']);
  const ofYonas = await familyOf(officer, yonas);
  expect(names(ofYonas.relatives)).toEqual(['Liya', 'Sara']);
  expect(names(ofYonas.dependants)).toEqual(['Hana']);
  expect(names((await familyOf(officer, sara)).dependants)).toEqual(['Hana']);
});

test('the primary guardian can be replaced, but a child is never without one', async ({
  system,
}) => {
  const officer = await signInWith(system, { role: 'records_officer' });
  const { child, tie: first } = await registerWithGuardian(officer, HANA);
  const yonas = await register(officer, YONAS);
  const refusal = async (request: ReturnType<TestClient['get']>) => {
    const { status, body } = await request;
    return [status, body.code];
  };
  const primary = async () =>
    (await familyOf(officer, child)).relatives
      .filter(({ isPrimaryGuardian }: Shown) => isPrimaryGuardian)
      .map(({ givenName }: Shown) => givenName);
  const path = `/api/people/${child}/family`;

  expect(await refusal(officer.delete(`${path}/${first}`))).toEqual([
    400,
    'family.guardian_required',
  ]);
  expect((await tie(officer, child, 'Parent', yonas, true)).status).toBe(204);
  expect(await primary()).toEqual(['Yonas']);

  // Sara stays a guardian, and can be the primary one again.
  const [, sara] = (await familyOf(officer, child)).relatives;
  expect(sara).toMatchObject({ givenName: 'Sara', isResponsible: true });
  expect((await officer.put(`${path}/${sara.id}/primary-guardian`)).status).toBe(204);
  expect(await primary()).toEqual(['Sara']);

  const [, father] = (await familyOf(officer, child)).relatives;
  expect((await officer.delete(`${path}/${father.id}`)).status).toBe(204);
  expect(names((await familyOf(officer, child)).relatives)).toEqual(['Sara']);
  expect(await refusal(officer.delete(`${path}/${father.id}`))).toEqual([
    404,
    'family.tie_not_found',
  ]);
  const kept = await queryAsOwner(
    system.database,
    'SELECT count(*)::int AS ended FROM people.family_tie WHERE ended_at IS NOT NULL',
  );
  expect(kept).toEqual([{ ended: 4 }]);
});

test('a guardian whose phone is the only one stays until there is another', async ({ system }) => {
  const officer = await signInWith(system, { role: 'records_officer' });
  const { child } = await registerWithGuardian(officer, { ...HANA, contact: { phones: [] } });
  const silent = { kind: 'new', ...SARA, givenName: 'Marta', phones: [] };

  const { status, body } = await officer.post(`/api/people/${child}/family`, {
    relationshipId: await relationship(officer, 'Parent'),
    relative: silent,
    isPrimaryGuardian: true,
  });

  expect([status, body.code]).toEqual([400, 'family.phone_missing']);
  expect(names((await familyOf(officer, child)).relatives)).toEqual(['Sara']);
  // Nor is Marta on record, whom the refused change would have added.
  expect((await officer.get('/api/people')).body.total).toBe(2);
});

test('an older sibling can become the guardian once they are 18', async ({ system }) => {
  const officer = await signInWith(system, { role: 'records_officer' });
  const { child: hana } = await registerWithGuardian(officer, HANA);
  // 18 on 12 Tahsas 2019, which is 21 December 2026.
  const { child: abel, tie: ofAbel } = await registerWithGuardian(officer, {
    ...bornOn(HANA, '2008-12-21'),
    givenName: 'Abel',
  });
  // Recorded from the side of Abel, so the tie has to be turned round.
  await tie(officer, abel, 'Sibling', hana);
  const sibling = (await familyOf(officer, hana)).relatives.find(
    ({ givenName }: Shown) => givenName === 'Abel',
  );
  const appoint = async () => {
    const path = `/api/people/${hana}/family/${sibling.id}/primary-guardian`;
    const { status, body } = await officer.put(path);
    return [status, body.code];
  };

  system.clock.set('2026-12-20T20:59:00Z');
  expect(await appoint()).toEqual([400, 'family.guardian_too_young']);
  expect((await officer.delete(`/api/people/${abel}/family/${ofAbel}`)).status).toBe(400);
  system.clock.set('2026-12-20T21:00:00Z');
  expect(await appoint()).toEqual([204, undefined]);
  // He needs no guardian himself any more.
  expect((await officer.delete(`/api/people/${abel}/family/${ofAbel}`)).status).toBe(204);

  const [first] = (await familyOf(officer, hana)).relatives;
  expect(first).toMatchObject({ givenName: 'Abel', isPrimaryGuardian: true });
  const { relatives, dependants } = await familyOf(officer, abel);
  expect([names(relatives), names(dependants)]).toEqual([[], ['Hana']]);
  // The child's guardian is changed with the child.
  expect((await officer.delete(`/api/people/${abel}/family/${dependants[0].id}`)).status).toBe(404);
});

test('a primary guardian replaced and ended at the same time leaves the child with one', async ({
  system,
}) => {
  const officer = await signInWith(system, { role: 'records_officer' });
  const { child, tie: ofSara } = await registerWithGuardian(officer, HANA);
  await tie(officer, child, 'Parent', await register(officer, YONAS));
  const [, father] = (await familyOf(officer, child)).relatives;
  const path = `/api/people/${child}/family`;
  const primary = async () =>
    names((await familyOf(officer, child)).relatives.filter((one: Shown) => one.isPrimaryGuardian));

  const [replaced, ended] = await whileChangesWait(system, 2, () => [
    officer.put(`${path}/${father.id}/primary-guardian`),
    officer.delete(`${path}/${ofSara}`),
  ]);

  expect(replaced!.status).toBe(204);
  // Too early, she is still needed; too late, that tie has already given way to another.
  expect([400, 404]).toContain(ended!.status);
  expect(await primary()).toEqual(['Yonas']);

  const relationshipId = await relationship(officer, 'Guardian');
  // On record already, for new people are recorded one after the other anyway.
  const marta = await register(officer, { ...YONAS, givenName: 'Marta' });
  const liya = await register(officer, { ...YONAS, givenName: 'Liya' });
  const appoint = (id: string) =>
    officer.post(path, {
      relationshipId,
      relative: { kind: 'existing', id },
      isPrimaryGuardian: true,
    });
  const both = await whileChangesWait(system, 2, () => [appoint(marta), appoint(liya)]);

  expect(both.map(({ status }) => status)).toEqual([204, 204]);
  expect(await primary()).toHaveLength(1);
});

test('only an adult is responsible for someone, as a parent too', async ({ system }) => {
  const officer = await signInWith(system, { role: 'records_officer' });
  const { child: hana } = await registerWithGuardian(officer, HANA);
  const { child: abel } = await registerWithGuardian(officer, {
    ...bornOn(HANA, '2010-06-01'),
    givenName: 'Abel',
    contact: { phones: ['0944 00 00 01'] },
  });
  const answer = await tie(officer, hana, 'Parent', abel);
  expect([answer.status, answer.body.code]).toEqual([400, 'family.guardian_too_young']);

  // Someone recorded as an adult, whose birth date is corrected later. No route does that yet.
  const yonas = await register(officer, YONAS);
  await tie(officer, hana, 'Parent', yonas);
  const parent = async (browser: TestClient) =>
    (await familyOf(browser, hana)).relatives.find((one: Shown) => one.givenName === 'Yonas');
  expect(await parent(officer)).toMatchObject({ isResponsible: true, phones: ['+251911234567'] });
  await queryAsOwner(
    system.database,
    `UPDATE people.person SET birth_date = '2010-06-01' WHERE id = '${yonas}'`,
  );

  const head = await signInWith(system, { role: 'section_head', sectionId: CHILDREN });
  expect(await parent(head)).toMatchObject({ isResponsible: false, phones: null });
  const { status, body } = await officer.post(`/api/people/${hana}/consents`, {
    tieId: (await parent(officer)).id,
    method: 'phone',
    givenOn: '2026-12-20',
  });
  expect([status, body.code]).toEqual([400, 'family.guardian_too_young']);
});

test('someone who died is no new primary guardian, and gave no consent since', async ({
  system,
}) => {
  const officer = await signInWith(system, { role: 'records_officer' });
  const { child, tie: saraTie } = await registerWithGuardian(officer, HANA);
  const abel = await register(officer, { ...bornOn(YONAS, '1980-10-20'), givenName: 'Abel' });
  await fileForm(officer, abel, FIRST_SEMESTER);
  expect((await tie(officer, child, 'Parent', abel)).status).toBe(204);
  const head = await signInAsHrHead(system);
  system.clock.advance({ days: 2 });
  await record(head, abel, await termination(head, '2026-12-22', 'death'));
  const late = await signInWith(system, { role: 'records_officer' });
  const { relatives } = await familyOf(late, child);
  const abelTie = relatives.find(({ id }: { id: string }) => id !== saraTie).id;
  const codeOf = ({ status, body }: { status: number; body?: { code?: string } }) => [
    ...[status, body?.code],
  ];

  const path = `/api/people/${child}/family/${abelTie}`;
  expect(codeOf(await late.put(`${path}/primary-guardian`))).toEqual([400, 'family.guardian_dead']);
  const other = { ...HANA, givenName: 'Liya', ...guardedBy(abel) };
  const { status, body } = await late.post('/api/people', await answered(late, other));
  expect([status, body.code]).toEqual([400, 'family.guardian_dead']);

  system.clock.advance({ days: 2 });
  const later = await signInWith(system, { role: 'records_officer' });
  const consentOn = (givenOn: string) =>
    later.post(`/api/people/${child}/consents`, { tieId: abelTie, method: 'written', givenOn });
  expect(codeOf(await consentOn('2026-12-23'))).toEqual([400, 'family.consent_after_death']);
  expect((await consentOn('2026-12-22')).status).toBe(204);

  // It was a mistake, and he is a Member again.
  await record(await signInAsHrHead(system), abel, readmission('2026-12-24'));
  expect((await later.put(`${path}/primary-guardian`)).status).toBe(204);
});

test('consent is recorded with who gave it, when and how', async ({ system }) => {
  const officer = await signInWith(system, { role: 'records_officer' });
  const given = { method: 'written', givenOn: '2026-12-18' };
  const hana = await register(officer, { ...HANA, family: { ...HANA.family, consent: given } });
  const yonas = await register(officer, YONAS);
  await tie(officer, hana, 'Parent', yonas);
  const abel = await registerWithGuardian(officer, { ...HANA, givenName: 'Abel' });
  await tie(officer, hana, 'Sibling', abel.child);
  const [, sibling, father] = (await familyOf(officer, hana)).relatives;
  const record = async (body: object) => {
    const answer = await officer.post(`/api/people/${hana}/consents`, body);
    return [answer.status, answer.body.code];
  };

  const byPhone = { tieId: father.id, method: 'phone', givenOn: '2026-12-20' };
  expect(await record(byPhone)).toEqual([204, undefined]);
  expect(await record({ ...byPhone, tieId: sibling.id })).toEqual([400, 'family.not_responsible']);
  expect(await record({ ...byPhone, tieId: abel.tie })).toEqual([404, 'family.tie_not_found']);
  expect(await record({ ...byPhone, givenOn: '2026-12-21' })).toEqual([
    400,
    'family.consent_in_future',
  ]);
  expect(await record({ ...byPhone, method: 'rumour' })).toEqual([400, 'app.invalid_request']);

  const { consents } = await familyOf(officer, hana);
  expect(consents).toMatchObject([
    { givenBy: { givenName: 'Yonas' }, method: 'phone', givenOn: '2026-12-20' },
    { givenBy: { givenName: 'Sara' }, ...given },
  ]);
  const alone = { ...YONAS, family: { consent: given } };
  const { status, body } = await officer.post('/api/people', alone);
  expect([status, body.code]).toEqual([400, 'family.not_responsible']);
});

test('relatives are found by name, within the reach of the user', async ({ system }) => {
  const officer = await signInWith(system, { role: 'records_officer' });
  const { child, guardian } = await registerWithGuardian(officer, HANA);
  await register(officer, { ...YONAS, givenName: 'Sari' });
  await registerWithGuardian(officer, bornOn(HANA, '2010-01-01'), { ...SARA, givenName: 'Sarina' });
  const find = async (browser: TestClient, name: string) => {
    const { status, body } = await browser.post('/api/relatives/search', { name });
    return status === 200 ? names(body.items) : [status, body.code];
  };

  expect(await find(officer, 'sar')).toEqual(['Sara', 'Sari', 'Sarina']);
  // In another spelling and order, as in the register, and who has the name itself first.
  expect(await find(officer, 'Sara  GIRMA')).toEqual(['Sara', 'Sarina']);
  expect(await find(officer, 'Girmma Sarra')).toEqual(['Sara', 'Sarina']);
  expect((await find(officer, 'sari'))[0]).toBe('Sari');
  expect(await find(officer, 'Sara Dawit')).toEqual([]);
  // It answers to names only.
  expect(await find(officer, '0933000001')).toEqual([]);
  expect(await find(officer, '%%')).toEqual([]);
  expect(await find(officer, 's')).toEqual([400, 'app.invalid_request']);
  expect(await find(officer, 'sar\u0000')).toEqual([400, 'app.invalid_request']);
  const { items } = (await officer.post('/api/relatives/search', { name: 'Sara' })).body;
  expect(items).toMatchObject([
    { id: guardian, sectionId: null, phones: ['+251933000001'] },
    { givenName: 'Sarina' },
  ]);
  // A child can be a sibling, but the search does not give away how to reach them.
  const children = (await officer.post('/api/relatives/search', { name: 'Hana Dawit' })).body.items;
  expect(children.map(({ phones }: typeof SARA) => phones)).toEqual([[], []]);

  const ofChildren = await signInWith(system, { role: 'hr_officer', sectionId: CHILDREN });
  expect(await find(ofChildren, 'sar')).toEqual(['Sara']);
  expect(await find(ofChildren, 'hana')).toEqual(['Hana']);
  expect((await ofChildren.post('/api/relatives/search', { name: 'hana' })).body.items[0].id).toBe(
    child,
  );
  for (const grant of [
    { role: 'system_administrator' as const },
    { role: 'hr_head' as const },
    { role: 'section_head' as const, sectionId: CHILDREN },
    { role: 'attendance_operator' as const },
    { role: 'auditor' as const },
  ]) {
    expect(await find(await signInWith(system, grant), 'sar')).toEqual([403, 'app.no_access']);
  }
});

test('of a guardian in another Section an officer learns the names and phones only', async ({
  system,
}) => {
  const officer = await signInWith(system, { role: 'records_officer' });
  const father = await register(officer, YONAS);
  const child = await register(officer, {
    ...HANA,
    family: { guardian: { relative: { kind: 'existing', id: father } } },
  });
  const ofChildren = await signInWith(system, { role: 'hr_officer', sectionId: CHILDREN });
  const find = async (browser: TestClient, name: string) =>
    (await browser.post('/api/relatives/search', { name })).body.items;

  const names = { givenName: 'Yonas', fatherName: 'Tesfaye', grandfatherName: 'Bekele' };
  const phones = ['+251911234567'];
  expect(await find(ofChildren, 'yonas')).toEqual([
    { id: father, ...names, sectionId: null, phones },
  ]);
  expect(await find(officer, 'yonas')).toEqual([
    { id: father, ...names, sectionId: YOUTH, phones },
  ]);
  expect(await find(ofChildren, 'hana')).toMatchObject([{ id: child, sectionId: CHILDREN }]);
});

test('a search that shows how to reach the guardian of a child is logged', async ({ system }) => {
  const officer = await signInWith(system, { role: 'records_officer' });
  const { child: hana } = await registerWithGuardian(officer, HANA);
  await registerWithGuardian(officer, HANA, { ...SARA, givenName: 'Marta', phones: [] });
  await register(officer, YONAS);
  const seenBy = async (browser: TestClient, name: string) => {
    const before = (await views(system)).length;
    const { items } = (await browser.post('/api/relatives/search', { name })).body;
    return [names(items), (await views(system)).slice(before)];
  };

  expect(await seenBy(officer, 'Sara')).toEqual([['Sara'], [hana]]);
  // No phone is shown of Marta, who has none, or of the child; and Yonas looks after nobody.
  expect(await seenBy(officer, 'Marta')).toEqual([['Marta'], []]);
  expect(await seenBy(officer, 'Hana')).toEqual([['Hana', 'Hana'], []]);
  expect(await seenBy(officer, 'Yonas')).toEqual([['Yonas'], []]);
  // Sara has no Section, but an officer of one Section reaches her through her daughter.
  const ofChildren = await signInWith(system, { role: 'hr_officer', sectionId: CHILDREN });
  expect(await seenBy(ofChildren, 'Sara')).toEqual([['Sara'], [hana]]);

  const [entry] = await auditEntries(system, 'family.guardian_viewed');
  expect(entry).toMatchObject({ record_id: hana, person_id: hana, changes: {}, details: {} });
});

test('each role reaches families as the access table says', async ({ system }) => {
  const officer = await signInWith(system, { role: 'records_officer' });
  const { child, tie: tieId } = await registerWithGuardian(officer, HANA);
  const parent = await relationship(officer, 'Parent');
  const cases: { role: Role; sectionId?: string; views: boolean; edits: boolean }[] = [
    { role: 'system_administrator', views: false, edits: false },
    { role: 'records_officer', views: true, edits: true },
    { role: 'records_officer', sectionId: YOUTH, views: false, edits: false },
    { role: 'hr_officer', views: true, edits: true },
    { role: 'hr_head', views: true, edits: false },
    { role: 'section_head', sectionId: CHILDREN, views: true, edits: false },
    { role: 'section_head', sectionId: YOUTH, views: false, edits: false },
    { role: 'attendance_operator', views: false, edits: false },
    { role: 'auditor', views: false, edits: false },
  ];

  for (const { role, sectionId, views: mayView, edits } of cases) {
    const browser = await signInWith(system, { role, ...(sectionId && { sectionId }) });
    const path = `/api/people/${child}`;
    const before = (await views(system)).length;
    const viewed = await browser.get(`${path}/family`);
    const label = `${role} ${sectionId ?? ''}`;
    expect(viewed.status, label).toBe(mayView ? 200 : 403);
    expect((await views(system)).slice(before), label).toEqual(mayView ? [child] : []);

    const changes = [
      await browser.post(`${path}/family`, {
        relationshipId: parent,
        relative: {
          kind: 'new',
          ...SARA,
          notDuplicateOf: await notDuplicates(browser, { as: 'relative', ...SARA }),
        },
      }),
      await browser.put(`${path}/family/${tieId}/primary-guardian`),
      await browser.post(`${path}/consents`, {
        tieId,
        method: 'spoken',
        givenOn: '2026-12-20',
      }),
      await browser.delete(`${path}/family/${tieId}`),
    ].map(({ status }) => status);
    // The last is refused to everyone, because a child needs a guardian.
    expect(changes, label).toEqual(edits ? [204, 204, 204, 400] : [403, 403, 403, 403]);
  }
  const stranger = system.client();
  expect((await stranger.get(`/api/people/${child}/family`)).status).toBe(401);
  expect((await officer.get(`/api/people/${crypto.randomUUID()}/family`)).status).toBe(404);
});

test('a Section Head sees of a guardian elsewhere only the name, relationship and phones', async ({
  system,
}) => {
  const officer = await signInWith(system, { role: 'records_officer' });
  const { child, guardian } = await registerWithGuardian(officer, HANA);
  const yonas = await register(officer, {
    ...YONAS,
    contact: { phones: ['0911 23 45 67'], address: { subCity: 'Bole' } },
  });
  await tie(officer, child, 'Parent', yonas);
  const abel = (await registerWithGuardian(officer, { ...HANA, givenName: 'Abel' })).child;
  await tie(officer, child, 'Sibling', abel);
  const head = await signInWith(system, { role: 'section_head', sectionId: CHILDREN });

  const { relatives } = await familyOf(head, child);

  const [sara, sibling, father] = relatives;
  const guardianOf = { relationshipId: expect.any(String), id: expect.any(String) };
  // Sara is in no Section and Yonas in another: neither has a profile that the user may open.
  expect(sara).toEqual({
    ...guardianOf,
    ...{ givenName: 'Sara', fatherName: 'Girma', grandfatherName: 'Wolde' },
    ...{ personId: null, isPrimaryGuardian: true, isResponsible: true },
    phones: ['+251933000001'],
  });
  expect(father).toEqual({
    ...guardianOf,
    ...{ givenName: 'Yonas', fatherName: 'Tesfaye', grandfatherName: 'Bekele' },
    ...{ personId: null, isPrimaryGuardian: false, isResponsible: true },
    phones: ['+251911234567'],
  });
  expect(sibling).toMatchObject({ personId: abel, phones: null });
  for (const id of [guardian, yonas]) {
    expect((await head.get(`/api/people/${id}`)).status).toBe(403);
    expect((await head.get(`/api/people/${id}/family`)).status).toBe(403);
  }
});

test('whoever sees a guardian is logged for each child of theirs', async ({ system }) => {
  const officer = await signInWith(system, { role: 'records_officer' });
  // Hana, and Abel who turns 18 on 21 December.
  const { child: hana, guardian } = await registerWithGuardian(officer, HANA);
  const abel = await register(officer, {
    ...bornOn(HANA, '2008-12-21'),
    family: { guardian: { relative: { kind: 'existing', id: guardian } } },
  });
  const viewer = await signInWith(system, { role: 'hr_head' });
  const administrator = await system.signInAsAdministrator();
  const seenAt = async (browser: TestClient, path: string) => {
    const before = (await views(system)).length;
    expect((await browser.get(`/api/people/${path}`)).status).toBe(200);
    return (await views(system)).slice(before).sort();
  };

  expect(await seenAt(viewer, guardian)).toEqual([hana, abel].sort());
  expect(await seenAt(viewer, `${guardian}/family`)).toEqual([hana, abel].sort());
  expect(await seenAt(viewer, `${abel}/family`)).toEqual([abel]);
  // A profile alone shows nothing about the guardian, nor does a System Administrator see Sara's.
  expect(await seenAt(viewer, hana)).toEqual([]);
  expect(await seenAt(administrator, guardian)).toEqual([]);

  system.clock.set('2026-12-21T09:00:00Z');
  const again = await signInWith(system, { role: 'hr_head' });
  expect(await seenAt(again, `${guardian}/family`)).toEqual([hana]);
  expect(await seenAt(again, `${abel}/family`)).toEqual([]);
});

test('changes to a family are logged for both people, without personal values', async ({
  system,
}) => {
  const officer = await signInWith(system, { role: 'records_officer' });
  const given = { method: 'spoken', givenOn: '2026-12-20' };
  const hana = await register(officer, { ...HANA, family: { ...HANA.family, consent: given } });
  const [sara] = (await familyOf(officer, hana)).relatives;
  const yonas = await register(officer, YONAS);
  await tie(officer, hana, 'Parent', yonas);
  const father = (await familyOf(officer, hana)).relatives[1];
  await officer.delete(`/api/people/${hana}/family/${father.id}`);

  const hidden = { sensitive: true };
  const added = await auditEntries(system, 'family.tie_added');
  expect(added.map(({ record_id, person_id }) => [record_id, person_id])).toEqual([
    [sara.id, hana],
    [sara.id, sara.personId],
    [father.id, hana],
    [father.id, yonas],
  ]);
  expect(added[0]).toMatchObject({
    record_type: 'family.tie',
    changes: { relationshipId: hidden, isPrimaryGuardian: { old: null, new: true } },
    details: {},
  });
  expect(await auditEntries(system, 'family.tie_ended')).toHaveLength(2);
  expect(await auditEntries(system, 'family.relative_added')).toMatchObject([
    {
      record_id: sara.personId,
      person_id: sara.personId,
      changes: { givenName: hidden, fatherName: hidden, grandfatherName: hidden, phones: hidden },
    },
  ]);
  expect(await auditEntries(system, 'family.consent_recorded')).toMatchObject([
    { person_id: hana, changes: { givenBy: hidden, method: hidden, givenOn: hidden } },
  ]);
  const stored = JSON.stringify(await auditEntries(system));
  for (const secret of ['Sara', 'Girma', '933000001', 'spoken']) {
    expect(stored).not.toContain(secret);
  }
});
