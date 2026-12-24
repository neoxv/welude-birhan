import { expect } from 'vitest';
import type { TestClient } from '../support/client.ts';
import { leave, record, signInAsHrHead } from '../support/decisions.ts';
import {
  CHILD_FORM,
  CLERGY_FORM,
  fileForm,
  FIRST_SEMESTER,
  membershipOf,
  PERMANENT_FORM,
  registerMember,
  standingOf,
  TRANSFER,
} from '../support/membership.ts';
import { bornOn, HANA, YONAS } from '../support/people.ts';
import type { TestSystem } from '../support/system.ts';
import { test } from '../support/test.ts';
import { signInWith } from '../support/users.ts';

/** How Category and Status go on from one day to the next, without a job that changes them. */

/** Category and Status at noon of a day in Addis Ababa. */
async function on(system: TestSystem, browser: TestClient, id: string, day: string) {
  system.clock.set(`${day}T09:00:00Z`);
  const { category, status } = await standingOf(browser, id);
  return `${category} ${status}`;
}

test('a transfer-in stays on Probation after three months, until the Permanent Form', async ({
  system,
}) => {
  const officer = await signInWith(system, { role: 'records_officer' });
  const { id, memberNumber } = await registerMember(officer, YONAS, TRANSFER);

  // From 11 Tahsas to 10 Megabit 2019.
  const { membership } = await membershipOf(officer, id);
  expect(membership).toMatchObject({
    status: 'probation',
    statusSince: '2026-12-20',
    statusUntil: null,
    probationEndsOn: '2027-03-19',
    forms: [{ formerSchool: TRANSFER.formerSchool, letterReference: TRANSFER.letterReference }],
  });
  expect(await on(system, officer, id, '2027-06-01')).toBe('candidate probation');

  expect(await fileForm(officer, id, PERMANENT_FORM)).toBe(memberNumber);
  expect(await on(system, officer, id, '2027-06-01')).toBe('regular active');
});

test('a Permanent Form during the three months makes the Member Regular at once and Active after them', async ({
  system,
}) => {
  const officer = await signInWith(system, { role: 'records_officer' });
  const { id, memberNumber } = await registerMember(officer, YONAS, TRANSFER);
  system.clock.set('2027-01-19T09:00:00Z');

  expect(await fileForm(officer, id, PERMANENT_FORM)).toBe(memberNumber);

  expect((await membershipOf(officer, id)).membership).toMatchObject({
    category: 'regular',
    categorySince: '2027-01-19',
    status: 'probation',
    statusSince: '2026-12-20',
    statusUntil: '2027-03-19',
    probationEndsOn: '2027-03-19',
    forms: [{ type: 'permanent' }, { type: 'temporary' }],
  });
  expect(await on(system, officer, id, '2027-03-19')).toBe('regular probation');
  expect(await on(system, officer, id, '2027-03-20')).toBe('regular active');
});

test('Probation after the first semester has no fixed end, and ends with the Permanent Form', async ({
  system,
}) => {
  const officer = await signInWith(system, { role: 'records_officer' });
  const { id, memberNumber } = await registerMember(officer, YONAS, FIRST_SEMESTER);
  expect((await membershipOf(officer, id)).membership).toMatchObject({
    statusUntil: null,
    probationEndsOn: null,
  });
  expect(await on(system, officer, id, '2029-01-01')).toBe('candidate probation');

  expect(await fileForm(officer, id, PERMANENT_FORM)).toBe(memberNumber);

  expect((await membershipOf(officer, id)).membership).toMatchObject({
    memberNumber,
    joinedOn: '2026-12-20',
    category: 'regular',
    status: 'active',
    statusSince: '2029-01-01',
  });
});

test('both Forms may be filed on one day', async ({ system }) => {
  const officer = await signInWith(system, { role: 'records_officer' });
  const { id } = await registerMember(officer, YONAS, FIRST_SEMESTER);

  await fileForm(officer, id, { ...PERMANENT_FORM, oldPaperId: '88/A' });

  expect((await membershipOf(officer, id)).membership).toMatchObject({
    ...{ category: 'regular', status: 'active', oldPaperId: '88/A' },
    ...{ categorySince: '2026-12-20', statusSince: '2026-12-20' },
  });
});

test('clergy and deacons become Active after six months', async ({ system }) => {
  const officer = await signInWith(system, { role: 'records_officer' });
  const { id } = await registerMember(officer, YONAS, CLERGY_FORM);
  const candidate = await registerMember(officer, YONAS, FIRST_SEMESTER);

  // From 11 Tahsas to 10 Sene 2019.
  expect((await membershipOf(officer, id)).membership).toMatchObject({
    statusUntil: '2027-06-17',
    probationEndsOn: '2027-06-17',
    forms: [{ churchEducation: CLERGY_FORM.clergy.churchEducation }],
  });
  expect(await on(system, officer, id, '2027-06-17')).toBe('regular probation');
  expect(await on(system, officer, id, '2027-06-18')).toBe('regular active');

  // For a Candidate, the six months begin with the Permanent Form: 11 Sene to 10 Tahsas 2020.
  await fileForm(officer, candidate.id, CLERGY_FORM);
  expect(await on(system, officer, candidate.id, '2027-12-20')).toBe('regular probation');
  expect(await on(system, officer, candidate.id, '2027-12-21')).toBe('regular active');
});

test('a Child who files a Permanent Form at 18 stays Active, as a deacon too', async ({
  system,
}) => {
  const officer = await signInWith(system, { role: 'records_officer' });
  const person = bornOn(HANA, '2008-12-21');
  const members = [
    await registerMember(officer, person, CHILD_FORM),
    await registerMember(officer, person, CHILD_FORM),
  ];
  system.clock.set('2026-12-21T09:00:00Z');

  for (const [index, form] of [PERMANENT_FORM, CLERGY_FORM].entries()) {
    const { id, memberNumber } = members[index]!;
    expect(await fileForm(officer, id, form)).toBe(memberNumber);
    expect((await membershipOf(officer, id)).membership).toMatchObject({
      ...{ category: 'regular', categorySince: '2026-12-21' },
      ...{ status: 'active', statusSince: '2026-12-20', statusUntil: null },
    });
  }
});

test('a Permanent Form does not end a leave', async ({ system }) => {
  const officer = await signInWith(system, { role: 'records_officer' });
  // 18 years old on the next day.
  const { id } = await registerMember(officer, bornOn(HANA, '2008-12-21'), CHILD_FORM);
  await record(await signInAsHrHead(system), id, leave('2026-12-20', '2027-06-01'));
  system.clock.set('2026-12-21T09:00:00Z');

  await fileForm(officer, id, PERMANENT_FORM);

  expect(await on(system, officer, id, '2027-06-01')).toBe('regular on_leave');
  expect(await on(system, officer, id, '2027-06-02')).toBe('regular active');
});
