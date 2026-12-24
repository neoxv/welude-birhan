import { expect } from 'vitest';
import { correctBirth } from '../support/editing.ts';
import { listed } from '../support/follow-up.ts';
import { CHILD_FORM, PERMANENT_FORM, registerMember, standingOf } from '../support/membership.ts';
import { merge } from '../support/merging.ts';
import { bornOn, HANA, register, YONAS } from '../support/people.ts';
import { test } from '../support/test.ts';
import { signInWith } from '../support/users.ts';

/** Joining two records so that the age does not fit the Category, as when a birth date is corrected. */

/** With a guardian, so that nothing else objects to a child. */
const GUARDED = { ...YONAS, family: HANA.family };
const YOUNG = { ...bornOn(YONAS, '2011-10-01'), family: HANA.family };

const answerTo = async (...of: Parameters<typeof merge>) => {
  const { status, body } = await merge(...of);
  return status === 200 ? status : [status, body.code];
};

test('a birth date that does not fit the Category is chosen only once it is confirmed', async ({
  system,
}) => {
  const officer = await signInWith(system, { role: 'records_officer' });
  const { id: member } = await registerMember(officer, GUARDED, PERMANENT_FORM);
  const learner = await register(officer, YOUNG);
  const pair = { kept: member, merged: learner };

  const choices = { birthDate: learner };
  expect(await answerTo(officer, pair, { choices })).toEqual([409, 'editing.age_unlike_category']);
  expect(await listed(officer, 'ages')).toEqual([]);

  expect(await answerTo(officer, pair, { choices, ageConfirmed: true })).toBe(200);
  expect(await listed(officer, 'ages')).toEqual([member]);
});

test('the same is asked if a Learner of that age takes over the Membership', async ({ system }) => {
  const officer = await signInWith(system, { role: 'records_officer' });
  const { id: member } = await registerMember(officer, GUARDED, PERMANENT_FORM);
  const learner = await register(officer, YOUNG);
  const pair = { kept: learner, merged: member };

  expect(await answerTo(officer, pair)).toEqual([409, 'editing.age_unlike_category']);
  expect(await answerTo(officer, pair, { ageConfirmed: true })).toBe(200);
  expect(await listed(officer, 'ages')).toEqual([learner]);
});

test('nothing is asked if the birth date that is kept fits', async ({ system }) => {
  const officer = await signInWith(system, { role: 'records_officer' });
  const { id: member } = await registerMember(officer, GUARDED, PERMANENT_FORM);
  await correctBirth(officer, member, '2011-10-01');
  const learner = await register(officer, YONAS);
  expect(await answerTo(officer, { kept: learner, merged: member })).toBe(200);
  expect(await listed(officer, 'ages')).toEqual([]);
});

// As if the birth date had been corrected in the profile.
test.for(['the Candidate', 'the Learner'] as const)(
  'whoever is under 18 after all is a Child again, with the record of %s kept',
  async (keeping, { system }) => {
    const officer = await signInWith(system, { role: 'records_officer' });
    const { id: candidate } = await registerMember(officer, bornOn(HANA, '2008-12-21'), CHILD_FORM);
    system.clock.set('2026-12-22T09:00:00Z');
    await system.runDailyJobs();
    expect(await standingOf(officer, candidate)).toMatchObject({ category: 'candidate' });
    const learner = await register(officer, bornOn(HANA, '2009-12-21'));
    const [kept, merged] =
      keeping === 'the Candidate' ? [candidate, learner] : [learner, candidate];
    const pair = { kept, merged };
    const choices = { birthDate: learner };

    expect(await answerTo(officer, pair, { choices })).toEqual([
      409,
      'editing.age_unlike_category',
    ]);
    expect(await answerTo(officer, pair, { choices, ageConfirmed: true })).toBe(200);

    expect(await standingOf(officer, kept)).toMatchObject({ category: 'child', status: 'active' });
    expect(await listed(officer, 'ages')).toEqual([]);
  },
);
