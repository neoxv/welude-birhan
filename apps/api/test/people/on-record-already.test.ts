import { describe, expect } from 'vitest';
import { auditEntries } from '../support/audit.ts';
import type { TestClient } from '../support/client.ts';
import { edit, historyOf, openDetails } from '../support/editing.ts';
import { familyOf, registerWithGuardian } from '../support/family.ts';
import { fileForm, PERMANENT_FORM, registerMember } from '../support/membership.ts';
import { HANA, notDuplicates, register, SARA, YONAS } from '../support/people.ts';
import { found } from '../support/searching.ts';
import { ADULTS } from '../support/settings.ts';
import { test } from '../support/test.ts';
import { CHILDREN, signInWith } from '../support/users.ts';

/** Registering someone who is on record only for another person, such as a guardian. */

/** What Sara lacks as a guardian. */
const REST = {
  givenName: SARA.givenName,
  fatherName: SARA.fatherName,
  grandfatherName: SARA.grandfatherName,
  personal: { gender: 'female', birthDate: { date: '1985-01-01', precision: 'day' } },
  contact: { phones: [] as string[] },
};
const attempt = async (browser: TestClient, person: object) => {
  const { status, body } = await browser.post('/api/people', person);
  return [status, body.code ?? 'registered'];
};

test('a guardian becomes a Learner on the same record', async ({ system }) => {
  const officer = await signInWith(system, { role: 'records_officer' });
  const { child, guardian } = await registerWithGuardian(officer, HANA);

  const { status, body } = await officer.post('/api/people', { ...REST, onRecordAs: guardian });

  expect([status, body]).toEqual([201, { id: guardian }]);
  const profile = (await officer.get(`/api/people/${guardian}`)).body;
  expect(profile).toMatchObject({
    ...{ givenName: 'Sara', isLearner: true, sectionId: ADULTS },
    personal: REST.personal,
    contact: { phones: ['+251933000001'] },
  });
  expect((await familyOf(officer, child)).relatives).toMatchObject([
    { personId: guardian, isPrimaryGuardian: true, phones: ['+251933000001'] },
  ]);
  expect(await found(officer, {})).toEqual(['Hana', 'Sara']);
  // The log has what was added, without the values, and not what was there before.
  const [entry] = (await auditEntries(system, 'people.learner_registered')).filter(
    ({ record_id }) => record_id === guardian,
  );
  expect(Object.keys(entry!.changes).sort()).toEqual([
    ...['birthDate', 'birthDatePrecision', 'gender', 'sectionId'],
  ]);
  expect(JSON.stringify(entry!.changes)).not.toContain('1985');
});

test('a guardian becomes a Member on the same record', async ({ system }) => {
  const officer = await signInWith(system, { role: 'records_officer' });
  const { guardian } = await registerWithGuardian(officer, HANA);

  const member = await registerMember(officer, { ...REST, onRecordAs: guardian }, PERMANENT_FORM);

  expect(member.id).toBe(guardian);
  expect((await officer.get(`/api/people/${guardian}`)).body).toMatchObject({
    ...{ isLearner: false, memberNumber: member.memberNumber, category: 'regular' },
  });
});

test('what is on record stays, and only what is missing is added', async ({ system }) => {
  const officer = await signInWith(system, { role: 'records_officer' });
  const { guardian } = await registerWithGuardian(officer, HANA);
  const typed = {
    ...REST,
    givenName: 'Sarah',
    personal: { ...REST.personal, placeOfBirth: 'Adama' },
    contact: { phones: ['0911 00 00 09', '0933 00 00 01'], address: { kebele: '12' } },
  };

  expect(await attempt(officer, { ...typed, onRecordAs: guardian })).toEqual([201, 'registered']);

  expect((await officer.get(`/api/people/${guardian}`)).body).toMatchObject({
    givenName: 'Sara',
    personal: { placeOfBirth: 'Adama' },
    contact: { phones: ['+251933000001', '+251911000009'], address: { kebele: '12' } },
  });
});

test('what is added is in the change history, and an edit that began before is told', async ({
  system,
}) => {
  const officer = await signInWith(system, { role: 'records_officer' });
  const { guardian } = await registerWithGuardian(officer, HANA);
  const save = await openDetails(officer, guardian);

  await officer.post('/api/people', { ...REST, onRecordAs: guardian });

  const items = await historyOf(officer, guardian);
  expect(items).toMatchObject([
    {
      ...{ names: [], reason: null },
      personal: [
        { field: 'gender', old: null, new: 'female' },
        { field: 'birthDate', old: null, new: REST.personal.birthDate },
      ],
    },
  ]);
  expect((await save({ gender: 'male' })).body.code).toBe('editing.changed_meanwhile');
  expect((await edit(officer, guardian, { kebele: '7' }, null)).status).toBe(204);
});

test('someone about whom nothing was missing has no change in the history', async ({ system }) => {
  const officer = await signInWith(system, { role: 'records_officer' });
  const { guardian } = await registerWithGuardian(officer, HANA);
  await edit(officer, guardian, REST.personal, null);

  expect(await attempt(officer, { ...REST, onRecordAs: guardian })).toEqual([201, 'registered']);

  expect(await historyOf(officer, guardian)).toHaveLength(1);
});

test('a view of the Forms of a guardian is logged like one of the profile', async ({ system }) => {
  const officer = await signInWith(system, { role: 'records_officer' });
  const { child, guardian } = await registerWithGuardian(officer, HANA);
  await officer.post('/api/people', { ...REST, onRecordAs: guardian });
  await fileForm(officer, guardian, PERMANENT_FORM);
  const views = async () =>
    (await auditEntries(system, 'family.guardian_viewed')).map(({ person_id }) => person_id);
  const before = await views();

  await officer.get(`/api/people/${guardian}/membership`);

  expect(await views()).toEqual([...before, child]);
});

test('the phones on record and the new ones are at most five', async ({ system }) => {
  const officer = await signInWith(system, { role: 'records_officer' });
  const { guardian } = await registerWithGuardian(officer, HANA);
  const phones = [1, 2, 3, 4, 5].map((digit) => `091100000${digit}`);
  const withPhones = (count: number) => ({
    ...REST,
    contact: { phones: phones.slice(0, count) },
    onRecordAs: guardian,
  });

  const { status, body } = await officer.post('/api/people', withPhones(5));
  expect([status, body.code, body.fields?.[0].path]).toEqual([
    ...[400, 'people.too_many_phones', 'contact.phones'],
  ]);
  expect(await attempt(officer, withPhones(4))).toEqual([201, 'registered']);
  expect((await officer.get(`/api/people/${guardian}`)).body.contact.phones).toHaveLength(5);
});

test('only someone who was not registered yet', async ({ system }) => {
  const officer = await signInWith(system, { role: 'records_officer' });
  const yonas = await register(officer, YONAS);
  const { guardian } = await registerWithGuardian(officer, HANA);

  expect(await attempt(officer, { ...YONAS, onRecordAs: yonas })).toEqual([
    ...[409, 'people.already_registered'],
  ]);
  expect(await attempt(officer, { ...REST, onRecordAs: crypto.randomUUID() })).toEqual([
    ...[404, 'people.person_not_found'],
  ]);
  const both = await Promise.all([
    attempt(officer, { ...REST, onRecordAs: guardian }),
    attempt(officer, { ...REST, onRecordAs: guardian }),
  ]);
  expect(both.sort()).toEqual([
    [201, 'registered'],
    [409, 'people.already_registered'],
  ]);
});

test('someone who looks after a child must be an adult', async ({ system }) => {
  const officer = await signInWith(system, { role: 'records_officer' });
  const { guardian } = await registerWithGuardian(officer, HANA);
  const young = {
    ...REST,
    personal: { gender: 'female', birthDate: { date: '2010-01-01', precision: 'day' } },
    family: { guardian: { relative: { kind: 'new', ...SARA, givenName: 'Marta' } } },
  };

  const { status, body } = await officer.post('/api/people', { ...young, onRecordAs: guardian });

  expect([status, body.code, body.fields?.[0].path]).toEqual([
    ...[400, 'family.guardian_too_young', 'personal.birthDate'],
  ]);
  // Nothing was saved.
  expect((await officer.get(`/api/people/${guardian}`)).body.personal.birthDate).toBeNull();
  expect(await found(officer, { text: 'Marta' })).toEqual([]);
});

describe('possible duplicates', () => {
  test('nobody is their own duplicate, and others are asked about', async ({ system }) => {
    const officer = await signInWith(system, { role: 'records_officer' });
    const { guardian } = await registerWithGuardian(officer, HANA);
    // An officer of one Section cannot be asked about her, so the two stay undecided.
    const ofAdults = await signInWith(system, { role: 'hr_officer', sectionId: ADULTS });
    const other = await register(ofAdults, { ...REST, contact: { phones: ['0911 00 00 09'] } });
    const search = { as: 'learner', ...SARA, birthDate: REST.personal.birthDate };

    expect((await notDuplicates(officer, search)).sort()).toEqual([guardian, other].sort());
    expect(await notDuplicates(officer, { ...search, onRecordAs: guardian })).toEqual([other]);
    const person = { ...REST, onRecordAs: guardian };
    expect(await attempt(officer, person)).toEqual([409, 'duplicates.undecided']);
    expect(await attempt(officer, { ...person, notDuplicateOf: [other] })).toEqual([
      ...[201, 'registered'],
    ]);
  });

  test('someone on record is compared by what is on record, for who may see it', async ({
    system,
  }) => {
    const officer = await signInWith(system, { role: 'records_officer' });
    const { guardian } = await registerWithGuardian(officer, HANA);
    const ofAdults = await signInWith(system, { role: 'hr_officer', sectionId: ADULTS });
    const other = await register(ofAdults, { ...REST, contact: { phones: ['0911 00 00 09'] } });
    const search = {
      ...{ as: 'learner', givenName: 'Martha', fatherName: 'Dawit', grandfatherName: 'Desta' },
      ...{ birthDate: REST.personal.birthDate, onRecordAs: guardian },
    };

    expect(await notDuplicates(officer, search)).toEqual([other]);
    const { status, body } = await ofAdults.post('/api/duplicates/search', search);
    expect([status, body.code]).toEqual([403, 'app.no_access']);
  });

  test('what was decided before is not asked again', async ({ system }) => {
    const officer = await signInWith(system, { role: 'records_officer' });
    const other = await register(officer, { ...REST, contact: { phones: ['0933 00 00 01'] } });
    // The new guardian was compared with her then.
    const { guardian } = await registerWithGuardian(officer, HANA);
    const search = { as: 'learner', ...SARA, birthDate: REST.personal.birthDate };

    expect(await notDuplicates(officer, { ...search, onRecordAs: guardian })).toEqual([]);
    expect(
      await attempt(officer, { ...REST, onRecordAs: guardian, notDuplicateOf: [other] }),
    ).toEqual([201, 'registered']);
  });
});

test('each role may do it as it may register people of the whole school', async ({ system }) => {
  const records = await signInWith(system, { role: 'records_officer' });
  const { guardian } = await registerWithGuardian(records, HANA);
  const person = { ...REST, onRecordAs: guardian };

  for (const grant of [
    ...[{ role: 'system_administrator' as const }, { role: 'hr_head' as const }],
    ...[{ role: 'attendance_operator' as const }, { role: 'auditor' as const }],
    { role: 'section_head' as const, sectionId: CHILDREN },
    // They reach her through her daughter, but may not open her profile.
    { role: 'hr_officer' as const, sectionId: CHILDREN },
    { role: 'records_officer' as const, sectionId: ADULTS },
  ]) {
    expect(await attempt(await signInWith(system, grant), person)).toEqual([403, 'app.no_access']);
  }
  const officer = await signInWith(system, { role: 'hr_officer' });
  expect(await attempt(officer, person)).toEqual([201, 'registered']);
});
