import { expect } from 'vitest';
import type { TestClient } from '../support/client.ts';
import { registerWithGuardian } from '../support/family.ts';
import { bornOn, HANA, register, SARA, YONAS } from '../support/people.ts';
import { test } from '../support/test.ts';
import { CHILDREN, signInWith } from '../support/users.ts';

/** What an adult who gave only the essential details still lacks. */
const optional = [
  ...['baptismalName', 'placeOfBirth', 'address', 'emergencyContact'],
  ...['educationLevel', 'occupation', 'employment'],
];

async function everythingOptional(browser: TestClient) {
  const { lists } = (await browser.get('/api/lists')).body;
  return {
    personal: { baptismalName: 'Kidane', placeOfBirth: 'Adama' },
    contact: {
      address: { kebele: '12' },
      emergencyContact: { name: 'Sara Girma', phone: '0933000001' },
    },
    work: {
      educationLevelId: lists.education_levels[0].id,
      occupationId: lists.occupations[0].id,
      employmentId: lists.employment[0].id,
    },
  };
}

/** What the profile says, after checking that the list agrees. */
async function missingIn(browser: TestClient, id: string): Promise<string[]> {
  const { missing } = (await browser.get(`/api/people/${id}`)).body;
  const { items } = (await browser.get('/api/people')).body;
  const listed = items.find((item: { id: string }) => item.id === id);
  expect(listed.isIncomplete, missing.join()).toBe(missing.length > 0);
  return missing;
}

test('a profile says which details are missing, until none is', async ({ system }) => {
  const officer = await signInWith(system, { role: 'records_officer' });
  const { personal, contact, work } = await everythingOptional(officer);
  const complete = {
    personal: { ...YONAS.personal, ...personal },
    contact: { ...YONAS.contact, ...contact },
    work,
  };

  expect(await missingIn(officer, await register(officer, YONAS))).toEqual(optional);
  // Skills and the field of study may well be none, and one part of an address is enough.
  expect(await missingIn(officer, await register(officer, { ...YONAS, ...complete }))).toEqual([]);
  for (const [detail, without] of Object.entries({
    baptismalName: { personal: { ...complete.personal, baptismalName: null } },
    placeOfBirth: { personal: { ...complete.personal, placeOfBirth: null } },
    address: { contact: { ...complete.contact, address: {} } },
    emergencyContact: { contact: { ...complete.contact, emergencyContact: null } },
    educationLevel: { work: { ...work, educationLevelId: null } },
    occupation: { work: { ...work, occupationId: null } },
    employment: { work: { ...work, employmentId: null } },
  })) {
    const id = await register(officer, { ...YONAS, ...complete, ...without });
    expect(await missingIn(officer, id)).toEqual([detail]);
  }
});

test('a child also needs the consent and the phone of a guardian', async ({ system }) => {
  const officer = await signInWith(system, { role: 'records_officer' });
  const { personal, contact, work } = await everythingOptional(officer);
  const complete = (person: typeof HANA) => ({
    ...person,
    personal: { ...person.personal, ...personal },
    contact: { ...person.contact, ...contact },
    work,
  });
  const silent = { ...SARA, phones: [] };
  // 18 on 21 December.
  const almostAdult = complete(bornOn(HANA, '2008-12-21') as typeof HANA);

  const hana = await registerWithGuardian(officer, complete(HANA));
  const abel = await registerWithGuardian(officer, almostAdult, silent);

  // Missing consent does not block the registration.
  expect(await missingIn(officer, hana.child)).toEqual(['consent']);
  expect(await missingIn(officer, abel.child)).toEqual(['guardianPhone', 'consent']);
  await officer.post(`/api/people/${hana.child}/consents`, {
    tieId: hana.tie,
    method: 'written',
    givenOn: '2026-12-20',
  });
  expect(await missingIn(officer, hana.child)).toEqual([]);
  // Nothing is asked of someone who is only a guardian.
  expect(await missingIn(officer, hana.guardian)).toEqual([]);

  system.clock.set('2026-12-20T21:00:00Z');
  const again = await signInWith(system, { role: 'hr_officer' });
  expect(await missingIn(again, abel.child)).toEqual([]);
});

test('the needs of a child last until they are certainly 18', async ({ system }) => {
  const officer = await signInWith(system, { role: 'records_officer' });
  const { personal, contact, work } = await everythingOptional(officer);
  const people = [
    // Each with the day from which they are certainly 18.
    ['day', '2008-12-30', '2026-12-30'],
    ['month', '2008-12-24', '2027-01-08'], // Tahsas 2001
    ['month', '2009-09-08', '2027-09-10'], // Pagume 2001
    ['month', '2009-02-15', '2027-02-28'], // February 2009
    ['year', '2009-03-10', '2027-09-10'], // 2001 E.C.
    ['year', '2009-07-01', '2028-01-01'], // 2009 G.C., which ended on 22 Tahsas 2002
    ['age', '2009-06-21', '2027-12-21'], // 17 on 20 December 2026
  ] as const;
  const ids: string[] = [];
  for (const [precision, date] of people) {
    const child = bornOn(HANA, date, precision);
    const id = await register(officer, {
      ...child,
      personal: { ...child.personal, ...personal },
      contact: { ...HANA.contact, ...contact },
      work,
    });
    ids.push(id);
  }

  for (const [index, [precision, date, adultFrom]] of people.entries()) {
    const about = `${precision} ${date}`;
    system.clock.set(new Date(Date.parse(`${adultFrom}T09:00:00Z`) - 86_400_000).toISOString());
    const dayBefore = await signInWith(system, { role: 'hr_head' });
    expect(await missingIn(dayBefore, ids[index]!), about).toEqual(['consent']);
    system.clock.set(`${adultFrom}T09:00:00Z`);
    const onTheDay = await signInWith(system, { role: 'hr_head' });
    expect(await missingIn(onTheDay, ids[index]!), about).toEqual([]);
  }
});

test('only who may see personal details learns whether a profile is complete', async ({
  system,
}) => {
  const officer = await signInWith(system, { role: 'records_officer' });
  await register(officer, HANA);
  await register(officer, YONAS);
  const flags = async (browser: TestClient) =>
    (await browser.get('/api/people')).body.items.map(
      (item: { givenName: string; isIncomplete?: boolean }) => [item.givenName, item.isIncomplete],
    );

  expect(await flags(await signInWith(system, { role: 'hr_head' }))).toEqual([
    ['Hana', true],
    ['Sara', false],
    ['Yonas', true],
  ]);
  expect(await flags(await system.signInAsAdministrator())).toEqual([
    ['Hana', undefined],
    ['Sara', undefined],
    ['Yonas', undefined],
  ]);
  const both = await signInWith(
    system,
    { role: 'system_administrator' },
    { role: 'section_head', sectionId: CHILDREN },
  );
  expect(await flags(both)).toEqual([
    ['Hana', true],
    ['Sara', undefined],
    ['Yonas', undefined],
  ]);
});
