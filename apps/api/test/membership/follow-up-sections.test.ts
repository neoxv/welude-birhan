import { expect } from 'vitest';
import { followUp, listed } from '../support/follow-up.ts';
import { record, signInAsHrHead, termination } from '../support/decisions.ts';
import { CHILD_FORM, HONORARY_FORM, registerMember } from '../support/membership.ts';
import { bornOn, HANA, moveToSection, register, YONAS } from '../support/people.ts';
import { ADULTS, bands, JUNIORS, YOUTH_TO_35 } from '../support/settings.ts';
import type { TestSystem } from '../support/system.ts';
import { test } from '../support/test.ts';
import { CHILDREN, signInWith, YOUTH } from '../support/users.ts';

/** People whose age is not that of their Section, with the one that fits. */

const goTo = (system: TestSystem, day: string) => system.clock.set(`${day}T09:00:00Z`);
const signIn = async (system: TestSystem) => ({
  officer: await signInWith(system, { role: 'records_officer' }),
  head: await signInWith(system, { role: 'hr_head' }),
});

test('a Learner and a Member are listed on the birthday that takes them out of the band, until they move', async ({
  system,
}) => {
  const { officer, head } = await signIn(system);
  // 10 years old, and 11 on 12 Tahsas 2019.
  const learner = await register(officer, bornOn(HANA, '2015-12-22'));
  const { id: member } = await registerMember(officer, bornOn(HANA, '2015-12-22'), CHILD_FORM);
  await register(officer, YONAS);
  goTo(system, '2026-12-20');
  expect(await listed(head, 'sections')).toEqual([]);

  goTo(system, '2026-12-21');
  const { items, total } = await followUp(head, 'sections');
  expect(total).toBe(2);
  expect(items).toEqual(
    expect.arrayContaining([
      expect.objectContaining({
        ...{ id: learner, isLearner: true, sectionId: CHILDREN, fittingSectionId: JUNIORS },
      }),
      expect.objectContaining({
        ...{ id: member, category: 'child', sectionId: CHILDREN, fittingSectionId: JUNIORS },
      }),
    ]),
  );
  // Their age is in the profile, where each view of a child's details is logged.
  expect(JSON.stringify(items)).not.toMatch(/birth|age"/i);

  await moveToSection(system, learner, JUNIORS, '2026-12-21');
  expect(await listed(head, 'sections')).toEqual([member]);
});

test('someone too young for their Section, or too old for it, is listed', async ({ system }) => {
  const { officer, head } = await signIn(system);
  const young = await register(officer, { ...YONAS, givenName: 'Abel', sectionId: ADULTS });
  const old = await register(officer, {
    ...bornOn(YONAS, '1990-01-01'),
    ...{ givenName: 'Biruk', sectionId: YOUTH },
  });

  expect((await followUp(head, 'sections')).items).toMatchObject([
    { id: young, sectionId: ADULTS, fittingSectionId: YOUTH },
    { id: old, sectionId: YOUTH, fittingSectionId: ADULTS },
  ]);
});

test('a Learner too young for any Section is listed from the 4th birthday', async ({ system }) => {
  const { officer, head } = await signIn(system);
  // 12 Tahsas 2015.
  const id = await register(officer, bornOn(HANA, '2022-12-21'));
  expect(await listed(head, 'sections')).toEqual([]);

  goTo(system, '2026-12-21');

  expect((await followUp(head, 'sections')).items).toMatchObject([
    { id, sectionId: null, fittingSectionId: CHILDREN },
  ]);
  // Nobody asks that of the guardian, who is on record only for the child.
  expect((await followUp(head, 'sections')).total).toBe(1);
});

test('new age bands count from their first day', async ({ system }) => {
  const { officer, head } = await signIn(system);
  const almaz = await system.signInAsAdministrator();
  // 32 years old.
  const id = await register(officer, bornOn(YONAS, '1994-06-01'));
  const plan = async (startsOn: string, ages: object) =>
    expect((await almaz.post('/api/sections/age-bands', { startsOn, bands: ages })).status).toBe(
      201,
    );
  await plan('2026-12-25', YOUTH_TO_35);
  await plan('2027-01-05', bands([5, 10], [11, 14], [15, 18], [19, 30], [31, null]));

  goTo(system, '2026-12-24');
  expect(await listed(head, 'sections')).toEqual([]);
  goTo(system, '2026-12-25');
  expect((await followUp(head, 'sections')).items).toMatchObject([
    { id, sectionId: ADULTS, fittingSectionId: YOUTH },
  ]);
  goTo(system, '2027-01-04');
  const child = await register(officer, bornOn(HANA, '2022-06-01'));
  expect(await listed(head, 'sections')).toEqual([id]);

  // Now nobody takes a child of 4.
  goTo(system, '2027-01-05');
  expect((await followUp(head, 'sections')).items).toMatchObject([
    { id: child, sectionId: CHILDREN, fittingSectionId: null },
  ]);
});

test('an approximate birth date counts by its estimate, as in registration', async ({ system }) => {
  const { officer, head } = await signIn(system);
  // Some time in 2008 E.C., taken for 1 Megabit: 11 years old from 10 March 2027.
  const id = await register(officer, bornOn(HANA, '2016-03-10', 'year'));
  goTo(system, '2027-03-09');
  expect(await listed(head, 'sections')).toEqual([]);
  goTo(system, '2027-03-10');
  expect(await listed(head, 'sections')).toEqual([id]);
});

test('Honorary Members are listed, and whoever left the school is not', async ({ system }) => {
  const { officer, head } = await signIn(system);
  const misplaced = { ...YONAS, sectionId: ADULTS };
  const { id: honorary } = await registerMember(officer, misplaced, HONORARY_FORM);
  const { id: left } = await registerMember(officer, misplaced, HONORARY_FORM);
  const decider = await signInAsHrHead(system);
  await record(decider, left, await termination(decider, '2026-12-20'));

  expect(await listed(head, 'sections')).toEqual([honorary]);
});
