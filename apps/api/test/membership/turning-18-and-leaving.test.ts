import { describe, expect } from 'vitest';
import { auditEntries } from '../support/audit.ts';
import type { TestClient } from '../support/client.ts';
import {
  answerTo,
  callOff,
  leave,
  periodsOf,
  possible,
  readmission,
  record,
  signInAsHrHead,
  termination,
} from '../support/decisions.ts';
import {
  CHILD_FORM,
  fileForm,
  PERMANENT_FORM,
  registerMember,
  setCategory,
} from '../support/membership.ts';
import { confirm18 } from '../support/follow-up.ts';
import { bornOn, HANA } from '../support/people.ts';
import type { TestSystem } from '../support/system.ts';
import { test } from '../support/test.ts';
import { signInWith } from '../support/users.ts';

/** The 18th birthday of a Child who leaves the school, or is to leave it, around that day. */

const goTo = (system: TestSystem, day: string) => system.clock.set(`${day}T09:00:00Z`);

/** A Child whose termination and return are both planned: away in February 2027. */
async function awayInFebruary(system: TestSystem, officer: TestClient, birthDate: string) {
  const { id } = await registerMember(officer, bornOn(HANA, birthDate), CHILD_FORM);
  const head = await signInAsHrHead(system);
  await record(head, id, await termination(head, '2027-02-01'), readmission('2027-03-01'));
  return { id, head };
}

test.for([
  ['before', '2008-12-21', '2026-12-21'],
  ['between', '2009-02-15', '2027-03-01'],
  ['after', '2009-03-10', '2027-03-10'],
] as const)(
  'a birthday %s a planned termination and return changes the Category once, on the right day',
  async ([, birthDate, since], { system }) => {
    const officer = await signInWith(system, { role: 'records_officer' });
    const { id } = await awayInFebruary(system, officer, birthDate);

    // Every kind of day: before and on the birthday, away, and back.
    for (const day of [
      ...['2026-12-20', '2026-12-21', '2026-12-22', '2027-01-31', '2027-02-01', '2027-02-15'],
      ...['2027-02-28', '2027-03-01', '2027-03-09', '2027-03-10', '2027-03-11'],
    ]) {
      goTo(system, day);
      await system.runDailyJobs();
      const last = (await periodsOf(officer, id, 'category')).at(-1);
      expect(last, day).toEqual(
        day < since ? ['child', '2026-12-20', null] : ['candidate', since, null],
      );
    }

    expect(await auditEntries(system, 'membership.category_changed')).toHaveLength(1);
  },
);

test('the plan of someone who turned 18 can be called off, or give way to something else', async ({
  system,
}) => {
  const officer = await signInWith(system, { role: 'records_officer' });
  const [changed, onLeave, regular] = [
    await awayInFebruary(system, officer, '2008-12-21'),
    await awayInFebruary(system, officer, '2008-12-21'),
    await awayInFebruary(system, officer, '2008-12-21'),
  ];
  goTo(system, '2026-12-21');
  await system.runDailyJobs();

  await callOff(changed.head, changed.id, 'status');
  await record(onLeave.head, onLeave.id, leave('2026-12-21'));
  await fileForm(officer, regular.id, PERMANENT_FORM);

  expect(await periodsOf(changed.head, changed.id, 'status')).toEqual([
    ['active', '2026-12-20', '2027-01-31'],
    ['terminated', '2027-02-01', null],
  ]);
  expect((await periodsOf(onLeave.head, onLeave.id, 'status')).at(-1)).toEqual([
    ...['on_leave', '2026-12-21', null],
  ]);
  expect((await periodsOf(regular.head, regular.id, 'category')).at(-1)).toEqual([
    ...['regular', '2026-12-21', null],
  ]);
});

test('a Status is not taken to end a planned Category other than Special Regular', async ({
  system,
}) => {
  const officer = await signInWith(system, { role: 'records_officer' });
  const { id, head } = await awayInFebruary(system, officer, '2008-12-21');
  await setCategory(system, id, 'candidate', '2027-03-01');

  await record(head, id, leave('2026-12-20'));

  expect(await periodsOf(head, id, 'category')).toEqual([
    ['child', '2026-12-20', '2027-02-28'],
    ['candidate', '2027-03-01', null],
  ]);
});

describe('a Termination from before the change to Candidate, which reached the school later', () => {
  const JOINED = '2026-12-20';
  const categoriesOn = async (browser: TestClient, id: string) =>
    (await browser.get(`/api/people/${id}/timeline`)).body.items.filter(
      ({ kind }: { kind: string }) => kind === 'category',
    );

  test.for([
    ['the daily job', 'day', '2026-12-28', '2026-12-28'],
    ['an officer', 'year', '2027-09-20', '2027-09-20'],
  ] as const)(
    'takes the place of the change by %s, which stays on the timeline',
    async ([, precision, day, since], { system }) => {
      const officer = await signInWith(system, { role: 'records_officer' });
      const head = await signInAsHrHead(system);
      const born = precision === 'day' ? '2008-12-28' : '2009-03-10';
      const { id } = await registerMember(officer, bornOn(HANA, born, precision), CHILD_FORM);
      goTo(system, day);
      await system.runDailyJobs();
      if (precision === 'year') expect((await confirm18(officer, id)).status).toBe(204);
      expect((await periodsOf(head, id, 'category')).at(-1)).toEqual(['candidate', since, null]);
      goTo(system, '2027-10-01');

      expect(await possible(head, id, '2026-12-22')).toMatchObject({
        statuses: expect.arrayContaining(['terminated']),
        earliestTermination: JOINED,
        // Said before it is recorded, because the change goes away with it.
        takesBackTurning18: since,
      });
      expect((await possible(head, id, since)).takesBackTurning18).toBeNull();
      await record(head, id, await termination(head, '2026-12-22', 'death'));

      expect(await categoriesOn(head, id)).toMatchObject([
        { value: 'candidate', startsOn: since, isReplaced: true, isAutomatic: true },
        { value: 'child', startsOn: JOINED, endsOn: null, isReplaced: false },
      ]);
      // Whoever does not see decisions is not shown what never applied.
      expect(await categoriesOn(officer, id)).toMatchObject([{ value: 'child', endsOn: null }]);
      await system.runDailyJobs();
      expect(await auditEntries(system, 'membership.category_changed')).toHaveLength(1);
    },
  );

  test('is followed by the change on the right day if the person is readmitted', async ({
    system,
  }) => {
    const officer = await signInWith(system, { role: 'records_officer' });
    const head = await signInAsHrHead(system);
    const child = async () =>
      (await registerMember(officer, bornOn(HANA, '2009-01-10'), CHILD_FORM)).id;
    const [backBefore, backAfter] = [await child(), await child()];
    goTo(system, '2027-02-01');
    await system.runDailyJobs();
    for (const id of [backBefore, backAfter]) {
      await record(head, id, await termination(head, '2026-12-25'));
    }

    await record(head, backBefore, readmission('2027-01-05'));
    await record(head, backAfter, readmission('2027-01-20'));
    await system.runDailyJobs();

    expect((await periodsOf(head, backBefore, 'category')).at(-1)).toEqual([
      ...['candidate', '2027-01-10', null],
    ]);
    expect((await periodsOf(head, backAfter, 'category')).at(-1)).toEqual([
      ...['candidate', '2027-01-20', null],
    ]);
  });

  test('from the day of the change or later leaves it as it is', async ({ system }) => {
    const officer = await signInWith(system, { role: 'records_officer' });
    const head = await signInAsHrHead(system);
    const { id } = await registerMember(officer, bornOn(HANA, '2008-12-21'), CHILD_FORM);
    goTo(system, '2027-01-10');
    await system.runDailyJobs();

    await record(head, id, await termination(head, '2026-12-21'));

    expect(await periodsOf(head, id, 'category')).toEqual([
      ['child', '2026-12-20', '2026-12-20'],
      ['candidate', '2026-12-21', null],
    ]);
  });

  test('is still refused after a Form that came later', async ({ system }) => {
    const officer = await signInWith(system, { role: 'records_officer' });
    const head = await signInAsHrHead(system);
    const { id } = await registerMember(officer, bornOn(HANA, '2008-12-28'), CHILD_FORM);
    goTo(system, '2027-01-10');
    await system.runDailyJobs();
    await fileForm(officer, id, PERMANENT_FORM);

    for (const day of ['2026-12-22', '2027-01-09']) {
      expect(await answerTo(head, id, await termination(head, day))).toEqual([
        ...[409, 'membership.category_changed_later'],
      ]);
    }
    expect((await possible(head, id, '2026-12-22')).earliestTermination).toBe('2027-01-10');
  });
});
