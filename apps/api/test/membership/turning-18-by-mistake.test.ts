import { expect } from 'vitest';
import { auditEntries } from '../support/audit.ts';
import { leave, record, signInAsHrHead } from '../support/decisions.ts';
import { correctBirth } from '../support/editing.ts';
import { listed } from '../support/follow-up.ts';
import {
  CHILD_FORM,
  fileForm,
  membershipOf,
  PERMANENT_FORM,
  registerMember,
  standingOf,
} from '../support/membership.ts';
import { bornOn, HANA } from '../support/people.ts';
import type { TestSystem } from '../support/system.ts';
import { test } from '../support/test.ts';
import { signInWith } from '../support/users.ts';

/** A birth date on record made a Child a Candidate, and turns out to be wrong. */

const goTo = (system: TestSystem, day: string) => system.clock.set(`${day}T09:00:00Z`);

async function seemedToBe18(system: TestSystem) {
  const officer = await signInWith(system, { role: 'records_officer' });
  const { id } = await registerMember(officer, bornOn(HANA, '2008-12-21'), CHILD_FORM);
  goTo(system, '2026-12-22');
  await system.runDailyJobs();
  expect((await standingOf(officer, id)).category).toBe('candidate');
  return { officer, id };
}

test('they are a Child again once the date is corrected, and turn 18 on the right day', async ({
  system,
}) => {
  const { officer, id } = await seemedToBe18(system);

  await correctBirth(officer, id, '2008-12-24');

  expect((await membershipOf(officer, id)).membership).toMatchObject({
    ...{ category: 'child', categorySince: '2026-12-20', status: 'active' },
  });
  expect(await listed(officer, 'ages')).toEqual([]);
  // The history tells what was on record in the meantime, and the log who took it back.
  const hr = await signInWith(system, { role: 'hr_officer' });
  const { items } = (await hr.get(`/api/people/${id}/timeline`)).body;
  expect(items.filter(({ kind }: { kind: string }) => kind === 'category')).toMatchObject([
    { value: 'candidate', startsOn: '2026-12-21', isReplaced: true, isAutomatic: true },
    { value: 'child', startsOn: '2026-12-20', endsOn: null },
  ]);
  const [, back] = await auditEntries(system, 'membership.category_changed');
  expect(back).toMatchObject({
    actor_username: expect.any(String),
    person_id: id,
    changes: { category: { sensitive: true }, categorySince: { sensitive: true } },
  });

  goTo(system, '2026-12-24');
  await system.runDailyJobs();
  expect((await membershipOf(officer, id)).membership).toMatchObject({
    ...{ category: 'candidate', categorySince: '2026-12-24' },
  });
});

test('a date that leaves open whether they are 18 makes them a Child to review', async ({
  system,
}) => {
  const { officer, id } = await seemedToBe18(system);

  await correctBirth(officer, id, '2009-03-10', 'year');

  expect((await standingOf(officer, id)).category).toBe('child');
  expect(await listed(officer, 'birth-dates')).toEqual([id]);
  expect(await listed(officer, 'turned-18')).toEqual([]);
});

test('nothing changes if they are 18 all the same', async ({ system }) => {
  const { officer, id } = await seemedToBe18(system);

  await correctBirth(officer, id, '2007-12-21');

  expect((await membershipOf(officer, id)).membership.categorySince).toBe('2026-12-21');
});

test('a Form or a decision that has followed is not taken back', async ({ system }) => {
  const { officer, id } = await seemedToBe18(system);
  const { id: regular } = await registerMember(officer, bornOn(HANA, '2008-12-23'), CHILD_FORM);
  goTo(system, '2026-12-23');
  await system.runDailyJobs();
  await fileForm(officer, regular, PERMANENT_FORM);
  const head = await signInAsHrHead(system);
  await record(head, id, leave('2026-12-23'));

  await correctBirth(officer, id, '2011-10-01');
  await correctBirth(officer, regular, '2011-10-01');

  expect((await standingOf(officer, id)).category).toBe('candidate');
  expect((await standingOf(officer, regular)).category).toBe('regular');
  // An officer has to look at them.
  expect((await listed(officer, 'ages')).toSorted()).toEqual([id, regular].toSorted());
});
