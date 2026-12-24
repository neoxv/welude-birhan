import { expect } from 'vitest';
import { auditEntries } from '../support/audit.ts';
import { answered, bornOn, HANA, register, YONAS } from '../support/people.ts';
import { queryAsOwner } from '../support/postgres.ts';
import { ADULTS, INTERMEDIATES, JUNIORS, YOUTH_TO_35 } from '../support/settings.ts';
import { test } from '../support/test.ts';
import { CHILDREN, signInWith, YOUTH } from '../support/users.ts';

test('a newcomer is registered with only the essential details, as a Learner', async ({
  system,
}) => {
  const officer = await signInWith(system, { role: 'records_officer' });

  const created = await officer.post('/api/people', YONAS);

  expect(created.status).toBe(201);
  expect(Object.keys(created.body)).toEqual(['id']);
  const { status, body } = await officer.get(`/api/people/${created.body.id}`);
  expect(status).toBe(200);
  expect(body).toEqual({
    id: created.body.id,
    givenName: 'Yonas',
    fatherName: 'Tesfaye',
    grandfatherName: 'Bekele',
    sectionId: YOUTH,
    isLearner: true,
    isFormerLearner: false,
    memberNumber: null,
    category: null,
    status: null,
    personal: {
      gender: 'male',
      birthDate: { date: '2007-09-12', precision: 'day' },
      baptismalName: null,
      placeOfBirth: null,
    },
    contact: {
      phones: ['+251911234567'],
      address: { subCity: null, woreda: null, kebele: null, houseNumber: null, landmark: null },
      emergencyContact: null,
    },
    work: {
      educationLevelId: null,
      fieldOfStudy: null,
      occupationId: null,
      employmentId: null,
      skillIds: [],
    },
    missing: [
      ...['baptismalName', 'placeOfBirth', 'address', 'emergencyContact'],
      ...['educationLevel', 'occupation', 'employment'],
    ],
  });
});

test('everything else that is known can be recorded as well', async ({ system }) => {
  const officer = await signInWith(system, { role: 'hr_officer' });
  const { lists } = (await officer.get('/api/lists')).body;
  const personal = { ...YONAS.personal, baptismalName: 'Gebre Mariam', placeOfBirth: 'Adama' };
  const address = {
    subCity: 'Bole',
    woreda: '03',
    kebele: '12',
    houseNumber: '441/B',
    landmark: 'Behind the school',
  };
  const work = {
    educationLevelId: lists.education_levels[5].id,
    fieldOfStudy: 'Civil engineering',
    occupationId: lists.occupations[3].id,
    employmentId: lists.employment[1].id,
    skillIds: [lists.skills[0].id, lists.skills[2].id],
  };

  const id = await register(officer, {
    ...YONAS,
    personal,
    contact: {
      phones: ['0911234567', '+251 911 23 45 67', '0115 51 70 00'],
      address,
      emergencyContact: { name: 'Sara Tesfaye', phone: '0711 22 33 44' },
    },
    work: { ...work, skillIds: [...work.skillIds, work.skillIds[0]] },
  });

  const { body } = await officer.get(`/api/people/${id}`);
  expect(body.personal).toEqual(personal);
  expect(body.contact).toEqual({
    // The same number typed in two ways is one phone.
    phones: ['+251911234567', '+251115517000'],
    address,
    emergencyContact: { name: 'Sara Tesfaye', phone: '+251711223344' },
  });
  expect(body.work).toEqual(work);
});

test('each essential detail is required', async ({ system }) => {
  const officer = await signInWith(system, { role: 'records_officer' });
  const without = {
    givenName: { ...YONAS, givenName: ' ' },
    fatherName: { ...YONAS, fatherName: undefined },
    grandfatherName: { ...YONAS, grandfatherName: undefined },
    'personal.gender': { ...YONAS, personal: { ...YONAS.personal, gender: undefined } },
    'personal.birthDate': { ...YONAS, personal: { ...YONAS.personal, birthDate: undefined } },
    contact: { ...YONAS, contact: undefined },
  };

  for (const [path, person] of Object.entries(without)) {
    const { status, body } = await officer.post('/api/people', person);
    expect([status, body.code]).toEqual([400, 'app.invalid_request']);
    expect(body.fields.map((field: { path: string }) => field.path)).toEqual([path]);
  }
  expect((await officer.get('/api/people')).body.total).toBe(0);
});

test('names are in English spelling', async ({ system }) => {
  const officer = await signInWith(system, { role: 'records_officer' });
  const send = (givenName: string) => officer.post('/api/people', { ...YONAS, givenName });
  // Written as an escape, because Amharic script belongs only in the translation files.
  for (const name of ['\u12ee\u1293\u1235', 'Yonas2', 'Yonas, ', '-', 'x'.repeat(61)]) {
    expect((await send(name)).status, name).toBe(400);
  }

  for (const [typed, stored] of [
    ['  Gebre\u2019el   Haile ', "Gebre'el Haile"],
    ['G/Mariam', 'G/Mariam'],
    ['Wolde-Yes', 'Wolde-Yes'],
  ] as const) {
    const { body } = await send(typed);
    expect((await officer.get(`/api/people/${body.id}`)).body.givenName).toBe(stored);
  }
});

test('phone numbers are kept in one international format', async ({ system }) => {
  const officer = await signInWith(system, { role: 'records_officer' });
  const store = async (phone: string) => {
    const yonas = await answered(officer, { ...YONAS, contact: { phones: [phone] } });
    const { status, body } = await officer.post('/api/people', yonas);
    if (status !== 201) return status;
    return (await officer.get(`/api/people/${body.id}`)).body.contact.phones[0];
  };

  for (const typed of [
    ...['0911234567', '0911-23-45-67', '911 234 567', '251911234567', '+251 911 234 567'],
    ...['00251911234567', '+251 (0)911 234567'],
  ]) {
    expect(await store(typed), typed).toBe('+251911234567');
  }
  expect(await store('+1 (202) 555-0123')).toBe('+12025550123');
  for (const wrong of ['091123456', '09112345678', '+2519112345', '12025550123', 'no phone', '']) {
    expect(await store(wrong), wrong).toBe(400);
  }
});

test('the Section follows from the age on the day, and starts then', async ({ system }) => {
  system.clock.set('2026-12-20T21:30:00Z'); // Already 21 December at the school.
  const officer = await signInWith(system, { role: 'records_officer' });
  const sectionOf = async (date: string, precision?: string) => {
    const id = await register(officer, bornOn(HANA, date, precision));
    return (await officer.get(`/api/people/${id}`)).body.sectionId;
  };

  // 12 Tahsas is 21 December: the birthday counts in the Ethiopian calendar.
  expect(await sectionOf('2022-12-21')).toBe(CHILDREN);
  expect(await sectionOf('2022-12-22')).toBeNull();
  expect(await sectionOf('2015-12-22')).toBe(JUNIORS);
  expect(await sectionOf('2009-01-01', 'month')).toBe(INTERMEDIATES);
  expect(await sectionOf('2000-03-09', 'year')).toBe(YOUTH);
  expect(await sectionOf('1970-06-01', 'age')).toBe(ADULTS);

  const periods = await queryAsOwner(
    system.database,
    'SELECT DISTINCT starts_on::text, ends_on FROM people.section_period',
  );
  expect(periods).toEqual([{ starts_on: '2026-12-21', ends_on: null }]);
});

test('the Section follows from the ages that apply today', async ({ system }) => {
  const almaz = await system.signInAsAdministrator();
  await almaz.post('/api/sections/age-bands', { startsOn: '2027-01-10', bands: YOUTH_TO_35 });
  const officer = await signInWith(system, { role: 'records_officer' });
  const at33 = bornOn(YONAS, '1993-06-01');
  const before = await register(officer, at33);
  system.clock.set('2027-01-10T09:00:00Z');
  const again = await signInWith(system, { role: 'records_officer' });
  const after = await register(again, at33);

  expect((await again.get(`/api/people/${before}`)).body.sectionId).toBe(ADULTS);
  expect((await again.get(`/api/people/${after}`)).body.sectionId).toBe(YOUTH);
});

test('the officer may choose another Section than the suggested one', async ({ system }) => {
  const officer = await signInWith(system, { role: 'records_officer' });

  const id = await register(officer, { ...HANA, sectionId: JUNIORS });
  expect((await officer.get(`/api/people/${id}`)).body.sectionId).toBe(JUNIORS);

  const unknown = await officer.post('/api/people', { ...HANA, sectionId: crypto.randomUUID() });
  expect([unknown.status, unknown.body.code]).toEqual([400, 'settings.section_not_found']);
  const tooYoung = { ...bornOn(HANA, '2024-01-01'), sectionId: CHILDREN };
  const refused = await officer.post('/api/people', tooYoung);
  expect([refused.status, refused.body.code]).toEqual([400, 'people.too_young_for_section']);
});

test('a birth in the future is refused, but not one whose estimate is', async ({ system }) => {
  const officer = await signInWith(system, { role: 'records_officer' });
  const birthDateAfter = async (date: string, precision: string) => {
    const hana = await answered(officer, bornOn(HANA, date, precision));
    const { status, body } = await officer.post('/api/people', hana);
    if (status !== 201) return [status, body.code];
    return (await officer.get(`/api/people/${body.id}`)).body.personal.birthDate;
  };
  const refused = [400, 'people.birth_date_in_future'];

  expect(await birthDateAfter('2026-12-20', 'day')).toEqual({
    date: '2026-12-20',
    precision: 'day',
  });
  expect(await birthDateAfter('2026-12-21', 'day')).toEqual(refused);
  // 2019 E.C. began in September, and its middle is in March.
  expect(await birthDateAfter('2027-03-10', 'year')).toEqual({
    date: '2026-12-20',
    precision: 'year',
  });
  expect(await birthDateAfter('2028-03-09', 'year')).toEqual(refused);
  // Tahsas 2019 began on 10 December; Tir begins on 9 January.
  expect(await birthDateAfter('2026-12-24', 'month')).toEqual({
    date: '2026-12-20',
    precision: 'month',
  });
  expect(await birthDateAfter('2027-01-23', 'month')).toEqual(refused);
});

test('only what the lists offer can be chosen', async ({ system }) => {
  const almaz = await system.signInAsAdministrator();
  const officer = await signInWith(system, { role: 'records_officer' });
  const { lists } = (await officer.get('/api/lists')).body;
  await almaz.patch(`/api/lists/skills/items/${lists.skills[0].id}`, { retired: true });

  for (const work of [
    { educationLevelId: lists.skills[1].id },
    { occupationId: lists.skills[1].id },
    { employmentId: lists.skills[1].id },
    { skillIds: [lists.skills[1].id, lists.skills[0].id] },
  ]) {
    const { status, body } = await officer.post('/api/people', { ...YONAS, work });
    expect([status, body.code]).toEqual([400, 'settings.item_not_offered']);
  }
  expect((await officer.get('/api/people')).body.total).toBe(0);
});

test('a person keeps what was chosen from a list after it is retired', async ({ system }) => {
  const almaz = await system.signInAsAdministrator();
  const officer = await signInWith(system, { role: 'records_officer' });
  const { lists } = (await officer.get('/api/lists')).body;
  const work = {
    educationLevelId: lists.education_levels[0].id,
    fieldOfStudy: null,
    occupationId: lists.occupations[0].id,
    employmentId: lists.employment[0].id,
    skillIds: [lists.skills[0].id, lists.skills[1].id],
  };
  const id = await register(officer, { ...YONAS, work });

  for (const [list, itemId] of [
    ['education_levels', work.educationLevelId],
    ['occupations', work.occupationId],
    ['employment', work.employmentId],
    ['skills', work.skillIds[0]],
  ]) {
    const answer = await almaz.patch(`/api/lists/${list}/items/${itemId}`, { retired: true });
    expect(answer.status).toBe(200);
  }

  expect((await officer.get(`/api/people/${id}`)).body.work).toEqual(work);
  // It still has a name to show, but is offered to nobody else.
  const after = (await officer.get('/api/lists')).body.lists;
  expect(after.skills[0]).toMatchObject({ id: work.skillIds[0], retired: true });
  expect((await officer.post('/api/people', { ...YONAS, work })).status).toBe(400);
});

test('a registration is logged without any personal value', async ({ system }) => {
  const officer = await signInWith(system, { role: 'records_officer' });
  const { user } = (await officer.get('/api/session')).body;

  const id = await register(officer, YONAS);

  const [entry, ...others] = await auditEntries(system, 'people.learner_registered');
  expect(others).toEqual([]);
  const hidden = { sensitive: true };
  expect(entry).toMatchObject({
    actor_id: user.id,
    record_type: 'people.person',
    record_id: id,
    person_id: id,
    details: {},
  });
  expect(entry!.changes).toEqual({
    givenName: hidden,
    fatherName: hidden,
    grandfatherName: hidden,
    gender: hidden,
    birthDate: hidden,
    birthDatePrecision: hidden,
    phones: hidden,
    sectionId: { sensitive: true },
  });
});

test('invisible characters and impossible dates are refused, not sent to the database', async ({
  system,
}) => {
  const officer = await signInWith(system, { role: 'records_officer' });
  const almaz = await system.signInAsAdministrator();
  // NUL, a line break, a control character of Unicode, and half of a character.
  for (const text of ['Ada\u0000ma', 'Ada\nma', 'Ada\u0085ma', 'Adama\ud800']) {
    const address = { subCity: text, woreda: text, kebele: text, houseNumber: text };
    const { status, body } = await officer.post('/api/people', {
      ...YONAS,
      givenName: text.replace('\n', '\u0001'),
      personal: { ...YONAS.personal, baptismalName: `${text}\u0000`, placeOfBirth: text },
      contact: {
        phones: ['0911234567\u0000'],
        address: { ...address, landmark: text },
        emergencyContact: { name: `${text}\u0000`, phone: '0911234567\u0000' },
      },
      work: { fieldOfStudy: text },
    });
    expect(status).toBe(400);
    expect(body.fields.map(({ path }: { path: string }) => path).toSorted()).toEqual([
      'contact.address.houseNumber',
      'contact.address.kebele',
      'contact.address.landmark',
      'contact.address.subCity',
      'contact.address.woreda',
      'contact.emergencyContact.name',
      'contact.emergencyContact.phone',
      'contact.phones.0',
      'givenName',
      'personal.baptismalName',
      'personal.placeOfBirth',
      'work.fieldOfStudy',
    ]);
    expect((await almaz.post('/api/lists/skills/items', { name: text })).status).toBe(400);
    const signIn = { username: `almaz${text}`, password: 'made-up-passphrase' };
    expect((await system.client().post('/api/session', signIn)).status).toBe(400);
  }
  for (const date of ['0000-01-01', '0001-01-01', '1850-01-01', '2026-02-30']) {
    const { status, body } = await officer.post('/api/people', bornOn(YONAS, date));
    expect([status, body.code]).toEqual([400, 'app.invalid_request']);
  }
  expect((await officer.get('/api/people')).body.total).toBe(0);
});
