import { expect } from 'vitest';
import type { TestClient } from '../support/client.ts';
import { readmission, record, signInAsHrHead, termination } from '../support/decisions.ts';
import { followUp, listed } from '../support/follow-up.ts';
import {
  CLERGY_FORM,
  fileForm,
  FIRST_SEMESTER,
  PERMANENT_FORM,
  registerMember,
  TRANSFER,
} from '../support/membership.ts';
import { YONAS } from '../support/people.ts';
import type { TestSystem } from '../support/system.ts';
import { test } from '../support/test.ts';
import { signInWith } from '../support/users.ts';

/** Members whose Probation of fixed length ends within 14 days, or should have ended. */

const goTo = (system: TestSystem, day: string) => system.clock.set(`${day}T09:00:00Z`);
const member = async (officer: TestClient, form: object) =>
  (await registerMember(officer, YONAS, form)).id;

test('a transfer-in is listed from 14 days before the end until the Permanent Form', async ({
  system,
}) => {
  const officer = await signInWith(system, { role: 'hr_officer' });
  const id = await member(officer, TRANSFER);
  const others = [await member(officer, FIRST_SEMESTER), await member(officer, PERMANENT_FORM)];
  const item = async () => (await followUp(officer, 'probations')).items[0];

  // From 20 December 2026 to 19 March 2027.
  goTo(system, '2027-03-04');
  expect(await listed(officer, 'probations')).toEqual([]);
  goTo(system, '2027-03-05');
  expect(await item()).toMatchObject({
    ...{ id, givenName: 'Yonas', category: 'candidate', status: 'probation' },
    ...{ probationEndsOn: '2027-03-19', isOverdue: false, next: 'permanent_form' },
  });
  goTo(system, '2027-03-19');
  expect((await item()).isOverdue).toBe(false);
  goTo(system, '2027-03-20');
  expect(await item()).toMatchObject({ id, isOverdue: true });

  // After the first semester, Probation has no fixed end, so it is not listed however long it takes.
  goTo(system, '2029-01-01');
  expect(await listed(officer, 'probations')).toEqual([id]);
  await fileForm(officer, id, PERMANENT_FORM);
  expect(await listed(officer, 'probations')).toEqual([]);
  expect(others).toHaveLength(2);
});

test('a Probation that ends by itself is listed until it does', async ({ system }) => {
  const officer = await signInWith(system, { role: 'hr_officer' });
  // Six months, to 10 Sene 2019, which is 17 June 2027.
  const deacon = await member(officer, CLERGY_FORM);
  goTo(system, '2027-06-02');
  expect(await listed(officer, 'probations')).toEqual([]);
  goTo(system, '2027-06-17');
  expect((await followUp(officer, 'probations')).items).toMatchObject([
    { id: deacon, probationEndsOn: '2027-06-17', isOverdue: false, next: 'active' },
  ]);

  goTo(system, '2027-06-18');
  expect(await listed(officer, 'probations')).toEqual([]);
});

test('the earliest end comes first, and whoever left the school is not listed', async ({
  system,
}) => {
  const officer = await signInWith(system, { role: 'hr_officer' });
  const head = await signInAsHrHead(system);
  const first = await member(officer, TRANSFER);
  const left = await member(officer, TRANSFER);
  goTo(system, '2026-12-25');
  const second = await member(officer, TRANSFER);
  const readmitted = await member(officer, PERMANENT_FORM);
  goTo(system, '2027-02-01');
  await record(
    head,
    readmitted,
    await termination(head, '2027-01-01'),
    readmission('2027-02-01', '2027-03-21'),
  );
  await record(head, left, await termination(head, '2027-01-01'));
  goTo(system, '2027-03-15');

  const { items, total } = await followUp(officer, 'probations');

  expect(total).toBe(3);
  expect(items).toMatchObject([
    { id: first, probationEndsOn: '2027-03-19', next: 'permanent_form' },
    { id: readmitted, probationEndsOn: '2027-03-21', next: 'active' },
    { id: second, next: 'permanent_form' },
  ]);
});

test('a decision that is still to come is not taken for the end of the Probation', async ({
  system,
}) => {
  const officer = await signInWith(system, { role: 'hr_officer' });
  const head = await signInAsHrHead(system);
  const transfer = await member(officer, TRANSFER);
  const student = await member(officer, FIRST_SEMESTER);
  goTo(system, '2027-03-15');
  for (const id of [transfer, student]) {
    await record(head, id, await termination(head, '2027-03-25'));
  }

  // The Probation of the student has no fixed length, whatever is planned.
  expect((await followUp(officer, 'probations')).items).toMatchObject([
    { id: transfer, probationEndsOn: '2027-03-19', isOverdue: false, next: 'planned' },
  ]);
  goTo(system, '2027-03-24');
  expect((await followUp(officer, 'probations')).items).toMatchObject([
    { id: transfer, isOverdue: true, next: 'planned' },
  ]);
  goTo(system, '2027-03-25');
  expect(await listed(officer, 'probations')).toEqual([]);
});
