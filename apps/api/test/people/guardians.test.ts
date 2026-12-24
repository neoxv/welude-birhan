import { expect } from 'vitest';
import { auditEntries } from '../support/audit.ts';
import { familyOf, guardedBy, registerWithGuardian, relationship, tie } from '../support/family.ts';
import { answered, bornOn, HANA, register, SARA, YONAS } from '../support/people.ts';
import { queryAsOwner } from '../support/postgres.ts';
import { test } from '../support/test.ts';
import { CHILDREN, signInWith, YOUTH } from '../support/users.ts';

const withoutGuardian = { ...HANA, family: undefined };

test('nobody under 18 is registered without a guardian', async ({ system }) => {
  const officer = await signInWith(system, { role: 'records_officer' });

  const { status, body } = await officer.post('/api/people', withoutGuardian);

  expect([status, body.code]).toEqual([400, 'family.guardian_required']);
  expect(body.fields[0].path).toBe('family.guardian');
  expect((await officer.get('/api/people')).body.total).toBe(0);
  expect(await auditEntries(system, 'people.learner_registered')).toEqual([]);
});

test('the Ethiopian birthday decides who is under 18, also for an estimate', async ({ system }) => {
  // 11 Tahsas 2019 is 20 December 2026.
  const officer = await signInWith(system, { role: 'records_officer' });
  const attempt = async (date: string, precision: string) =>
    (await officer.post('/api/people', await answered(officer, bornOn(YONAS, date, precision))))
      .status;

  // 11 and 12 Tahsas 2001. A Gregorian birthday would come on other days.
  expect(await attempt('2008-12-20', 'day')).toBe(201);
  expect(await attempt('2008-12-21', 'day')).toBe(400);
  // Tahsas 2001, whose middle has not come yet; and Hidar 2001.
  expect(await attempt('2008-12-24', 'month')).toBe(400);
  expect(await attempt('2008-11-24', 'month')).toBe(201);
  // 2001 and 2000 E.C.
  expect(await attempt('2009-03-10', 'year')).toBe(400);
  expect(await attempt('2008-03-09', 'year')).toBe(201);
  // Estimated ages of 17 and 18.
  expect(await attempt('2009-06-21', 'age')).toBe(400);
  expect(await attempt('2008-06-21', 'age')).toBe(201);
  // The estimate for 2001 is 18 by April 2027, but someone born at the end of that year is not.
  system.clock.set('2027-04-01T09:00:00Z');
  expect(await attempt('2009-03-10', 'year')).toBe(400);
});

test('a new guardian is a Person, neither Learner nor Member', async ({ system }) => {
  const officer = await signInWith(system, { role: 'hr_officer' });

  const id = await register(officer, HANA);

  const { relatives, dependants, consents } = await familyOf(officer, id);
  expect(relatives).toEqual([
    {
      id: expect.any(String),
      personId: expect.any(String),
      givenName: 'Sara',
      fatherName: 'Girma',
      grandfatherName: 'Wolde',
      relationshipId: await relationship(officer, 'Guardian'),
      isPrimaryGuardian: true,
      isResponsible: true,
      hasDied: false,
      phones: ['+251933000001'],
    },
  ]);
  expect([dependants, consents]).toEqual([[], []]);
  const sara = (await officer.get(`/api/people/${relatives[0].personId}`)).body;
  expect(sara).toMatchObject({
    givenName: 'Sara',
    isLearner: false,
    sectionId: null,
    personal: { gender: null, birthDate: null },
    contact: { phones: ['+251933000001'] },
    missing: [],
  });
  expect((await familyOf(officer, sara.id)).dependants).toMatchObject([
    { personId: id, givenName: 'Hana', isPrimaryGuardian: true },
  ]);
});

test('siblings share a guardian who is on record', async ({ system }) => {
  const officer = await signInWith(system, { role: 'records_officer' });
  const { guardian } = await registerWithGuardian(officer, HANA);
  const parent = await relationship(officer, 'Parent');

  const abel = await register(officer, {
    ...HANA,
    givenName: 'Abel',
    family: {
      guardian: { relationshipId: parent, relative: { kind: 'existing', id: guardian } },
    },
  });

  expect((await familyOf(officer, abel)).relatives).toMatchObject([
    { personId: guardian, relationshipId: parent, isPrimaryGuardian: true },
  ]);
  const { dependants } = await familyOf(officer, guardian);
  expect(dependants.map(({ givenName }: typeof HANA) => givenName)).toEqual(['Abel', 'Hana']);
  // Sara is on record once.
  expect((await officer.get('/api/people')).body.total).toBe(3);
});

test('the required phone may be the guardian\u2019s', async ({ system }) => {
  const officer = await signInWith(system, { role: 'records_officer' });
  const attempt = async (person: object, phones: string[], guardian?: typeof SARA | string) => {
    const sent = {
      ...person,
      contact: { phones },
      family: undefined,
      ...(guardian && guardedBy(guardian)),
    };
    const { status, body } = await officer.post('/api/people', await answered(officer, sent));
    return status === 201 ? status : [status, body.code, body.fields[0].path];
  };
  const refused = [400, 'family.phone_missing', 'contact.phones.0'];
  const silent = { ...SARA, phones: [] };

  expect(await attempt(HANA, [], SARA)).toBe(201);
  expect(await attempt(YONAS, [], SARA)).toBe(201);
  expect(await attempt(HANA, ['0911 23 45 67'], silent)).toBe(201);
  expect(await attempt(HANA, [], silent)).toEqual(refused);
  expect(await attempt(YONAS, [])).toEqual(refused);

  const people = (await officer.get('/api/people')).body;
  expect(people.total).toBe(6);
  const quiet = await registerWithGuardian(officer, HANA, silent);
  expect(await attempt(HANA, [], quiet.guardian)).toEqual(refused);
  expect((await officer.get('/api/people')).body.total).toBe(8);
});

test('a guardian is an adult who exists', async ({ system }) => {
  const officer = await signInWith(system, { role: 'records_officer' });
  const hana = await register(officer, HANA);
  const yonas = await register(officer, YONAS);
  const attempt = async (guardian: string) => {
    const child = await answered(officer, { ...HANA, ...guardedBy(guardian) });
    const { status, body } = await officer.post('/api/people', child);
    return [status, body.code];
  };

  expect(await attempt(hana)).toEqual([400, 'family.guardian_too_young']);
  expect(await attempt(crypto.randomUUID())).toEqual([404, 'people.person_not_found']);
  expect(await attempt(yonas)).toEqual([201, undefined]);
  const skills = (await officer.get('/api/lists')).body.lists.skills[0].id;
  const { status, body } = await officer.post('/api/people', {
    ...HANA,
    family: { guardian: { ...HANA.family.guardian, relationshipId: skills } },
  });
  expect([status, body.code]).toEqual([400, 'settings.item_not_offered']);
});

test('a failed registration leaves neither the child nor the new guardian', async ({ system }) => {
  const officer = await signInWith(system, { role: 'records_officer' });

  const { status, body } = await officer.post('/api/people', {
    ...HANA,
    family: { ...HANA.family, consent: { method: 'written', givenOn: '2026-12-21' } },
  });

  expect([status, body.code]).toEqual([400, 'family.consent_in_future']);
  expect((await officer.get('/api/people')).body.total).toBe(0);
  expect((await auditEntries(system)).filter(({ person_id }) => person_id)).toEqual([]);
});

test('nobody is their own guardian, nor two people each other\u2019s', async ({ system }) => {
  const officer = await signInWith(system, { role: 'records_officer' });
  const yonas = await register(officer, YONAS);
  const marta = await register(officer, { ...YONAS, givenName: 'Marta' });
  const outcome = async (request: ReturnType<typeof tie>) => {
    const { status, body } = await request;
    return [status, body.code];
  };

  expect(await outcome(tie(officer, yonas, 'Guardian', yonas, true))).toEqual([
    400,
    'family.own_relative',
  ]);
  expect(await outcome(tie(officer, yonas, 'Guardian', marta, true))).toEqual([204, undefined]);
  for (const name of ['Guardian', 'Parent', 'Sibling']) {
    expect(await outcome(tie(officer, marta, name, yonas, true))).toEqual([
      409,
      'family.already_tied',
    ]);
  }

  const [one, other] = await Promise.all([
    register(officer, { ...YONAS, givenName: 'Abel' }),
    register(officer, { ...YONAS, givenName: 'Liya' }),
  ]);
  const statuses = await Promise.all([
    tie(officer, one, 'Guardian', other, true),
    tie(officer, other, 'Guardian', one, true),
  ]);
  expect(statuses.map(({ status }) => status).sort()).toEqual([204, 409]);
});

test('the database refuses mutual guardians and a second primary one by itself', async ({
  system,
}) => {
  const officer = await signInWith(system, { role: 'records_officer' });
  const { child, guardian } = await registerWithGuardian(officer, HANA);
  const yonas = await register(officer, YONAS);
  const add = (person: string, relative: string) =>
    queryAsOwner(
      system.database,
      `INSERT INTO people.family_tie
         (id, person_id, relative_id, relationship_id, is_primary_guardian, added_at)
       VALUES (gen_random_uuid(), '${person}', '${relative}', gen_random_uuid(), true, now())`,
    );

  await expect(add(guardian, child)).rejects.toMatchObject({ constraint: 'family_tie_once' });
  await expect(add(child, yonas)).rejects.toMatchObject({
    constraint: 'family_tie_one_primary_guardian',
  });
  await expect(add(yonas, yonas)).rejects.toMatchObject({ constraint: 'family_tie_to_oneself' });
});

test('an officer of one Section chooses guardians only among those they reach', async ({
  system,
}) => {
  const everywhere = await signInWith(system, { role: 'records_officer' });
  const { guardian } = await registerWithGuardian(everywhere, HANA);
  const yonas = await register(everywhere, YONAS);
  const officer = await signInWith(system, { role: 'records_officer', sectionId: CHILDREN });
  const attempt = async (id: string) => {
    const { status, body } = await officer.post('/api/people', {
      ...HANA,
      givenName: 'Abel',
      ...guardedBy(id),
    });
    return [status, body.code];
  };

  // Hana is in their Section, so they know her guardian; Yonas is in another.
  expect(await attempt(guardian)).toEqual([201, undefined]);
  expect(await attempt(yonas)).toEqual([403, 'app.no_access']);
  expect((await auditEntries(system, 'identity.access_refused')).at(-1)).toMatchObject({
    person_id: yonas,
  });
  // The same for an id that belongs to nobody, so that it does not tell who exists.
  expect(await attempt(crypto.randomUUID())).toEqual([403, 'app.no_access']);
  const ofYouth = await signInWith(system, { role: 'records_officer', sectionId: YOUTH });
  expect((await ofYouth.post('/api/people', { ...YONAS, ...guardedBy(guardian) })).status).toBe(
    403,
  );
});
