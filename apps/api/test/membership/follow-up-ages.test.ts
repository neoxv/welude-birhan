import { expect } from 'vitest';
import { leave, record, signInAsHrHead, termination } from '../support/decisions.ts';
import { correctBirth } from '../support/editing.ts';
import { followUp, listed } from '../support/follow-up.ts';
import {
  CHILD_FORM,
  HONORARY_FORM,
  PERMANENT_FORM,
  registerMember,
  setCategory,
  TRANSFER,
} from '../support/membership.ts';
import { bornOn, HANA, YONAS } from '../support/people.ts';
import { test } from '../support/test.ts';
import { signInWith } from '../support/users.ts';

/** Members whose age does not fit their Category, after the birth date has been corrected. */

/** With a guardian, so that nothing else objects to a child. */
const GUARDED = { ...YONAS, family: HANA.family };

test('a Regular Member under 18 is listed until the birth date is right or they are 18', async ({
  system,
}) => {
  const officer = await signInWith(system, { role: 'records_officer' });
  const { id, memberNumber } = await registerMember(officer, GUARDED, PERMANENT_FORM);
  expect(await listed(officer, 'ages')).toEqual([]);

  await correctBirth(officer, id, '2008-12-22');
  const list = await followUp(officer, 'ages');
  expect(list).toMatchObject({ total: 1, items: [{ id, memberNumber, category: 'regular' }] });
  // The age is in the profile, where each view of a child's details is logged.
  expect(JSON.stringify(list)).not.toMatch(/birth|age"|2008/i);

  system.clock.set('2026-12-22T09:00:00Z');
  expect(await listed(officer, 'ages')).toEqual([]);
  await correctBirth(officer, id, '2011-10-01');
  expect(await listed(officer, 'ages')).toEqual([id]);
  await correctBirth(officer, id, '2007-09-12');
  expect(await listed(officer, 'ages')).toEqual([]);
});

test('a Candidate who became one by turning 18, as it seemed, is listed; one with a Form is not', async ({
  system,
}) => {
  const officer = await signInWith(system, { role: 'records_officer' });
  const { id: child } = await registerMember(officer, bornOn(HANA, '2008-12-21'), CHILD_FORM);
  const { id: transferred } = await registerMember(officer, GUARDED, TRANSFER);
  system.clock.set('2026-12-21T09:00:00Z');
  await system.runDailyJobs();
  expect(await listed(officer, 'turned-18')).toEqual([child]);
  // Decided about a Candidate, so that the correction does not make them a Child again.
  const head = await signInAsHrHead(system);
  await record(head, child, leave('2026-12-22'));

  await correctBirth(officer, transferred, '2011-10-01');
  await correctBirth(officer, child, '2011-10-01');

  expect(await listed(officer, 'ages')).toEqual([child]);
  expect(await listed(officer, 'turned-18')).toEqual([]);
  // An exact date that makes them 18 later, or one that only leaves it open.
  await correctBirth(officer, child, '2008-12-22');
  expect(await listed(officer, 'ages')).toEqual([child]);
  await correctBirth(officer, child, '2009-03-10', 'year');
  expect(await listed(officer, 'ages')).toEqual([child]);
  await correctBirth(officer, child, '2008-03-09', 'year');
  expect(await listed(officer, 'ages')).toEqual([]);
  expect(await listed(officer, 'turned-18')).toEqual([child]);
});

test('every Category has its age, and whoever left the school is not listed', async ({
  system,
}) => {
  const officer = await signInWith(system, { role: 'hr_officer' });
  const member = async (form: object) => (await registerMember(officer, GUARDED, form)).id;
  const child = (await registerMember(officer, HANA, CHILD_FORM)).id;
  const [candidate, honorary, special, left] = [
    await member(TRANSFER),
    await member(HONORARY_FORM),
    await member(PERMANENT_FORM),
    await member(PERMANENT_FORM),
  ];
  await setCategory(system, special, 'special_regular', '2026-12-20');
  const head = await signInAsHrHead(system);
  await record(head, left, await termination(head, '2026-12-20'));
  // They are 3 and 37.
  for (const id of [child, candidate, honorary, left])
    await correctBirth(officer, id, '2022-12-21');
  await correctBirth(officer, special, '1988-12-21');

  const unlike = await listed(officer, 'ages');
  expect(unlike.toSorted()).toEqual([child, candidate, honorary, special].toSorted());

  // They turn 4, and 38.
  system.clock.set('2026-12-21T09:00:00Z');
  expect(await listed(officer, 'ages')).toEqual([special]);
  system.clock.set('2026-12-22T09:00:00Z');
  expect(await listed(officer, 'ages')).toEqual([]);
});

test('a Child who is 18 or older is only on the lists for that', async ({ system }) => {
  const officer = await signInWith(system, { role: 'records_officer' });
  const { id: exact } = await registerMember(officer, HANA, CHILD_FORM);
  const { id: approximate } = await registerMember(officer, HANA, CHILD_FORM);
  await correctBirth(officer, exact, '2005-10-01');
  await correctBirth(officer, approximate, '2006-03-10', 'year');

  expect(await listed(officer, 'ages')).toEqual([]);
  await system.runDailyJobs();

  expect(await listed(officer, 'ages')).toEqual([]);
  expect(await listed(officer, 'turned-18')).toEqual([exact]);
  expect(await listed(officer, 'birth-dates')).toEqual([approximate]);
});
