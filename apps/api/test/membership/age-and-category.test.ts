import { expect } from 'vitest';
import type { TestClient } from '../support/client.ts';
import { historyOf } from '../support/editing.ts';
import {
  CHILD_FORM,
  HONORARY_FORM,
  PERMANENT_FORM,
  registerMember,
  setCategory,
  standingOf,
  TRANSFER,
} from '../support/membership.ts';
import { bornOn, HANA, register, YONAS } from '../support/people.ts';
import { test } from '../support/test.ts';
import { signInWith } from '../support/users.ts';

/** Correcting a birth date so that the new age does not fit the Category of the Member. */

/** With a guardian, so that nothing else objects to a child. */
const GUARDED = { ...YONAS, family: HANA.family };

const unlikeCategory = [409, 'editing.age_unlike_category'];
const born = (date: string, precision = 'day') => ({ birthDate: { date, precision } });
const recordedBirth = async (browser: TestClient, id: string) =>
  (await browser.get(`/api/people/${id}/details`)).body.details.birthDate;

/** Corrects the birth date, and gives the status or the refusal. */
async function correct(officer: TestClient, id: string, changes: object, more: object = {}) {
  const { version } = (await officer.get(`/api/people/${id}/details`)).body;
  const { status, body } = await officer.patch(`/api/people/${id}/details`, {
    ...{ version, reason: 'The paper says so', changes },
    ...more,
  });
  return status === 204 ? status : [status, body.code];
}

test('a Regular Member of 15 is recorded only once the officer has confirmed it', async ({
  system,
}) => {
  const officer = await signInWith(system, { role: 'records_officer' });
  const { id } = await registerMember(officer, GUARDED, PERMANENT_FORM);
  const changes = { ...born('2011-10-01'), givenName: 'Yohannes' };

  expect(await correct(officer, id, changes)).toEqual(unlikeCategory);
  expect(await recordedBirth(officer, id)).toEqual(YONAS.personal.birthDate);
  expect(await historyOf(officer, id)).toEqual([]);

  expect(await correct(officer, id, changes, { ageConfirmed: true })).toBe(204);
  expect(await recordedBirth(officer, id)).toEqual(changes.birthDate);
  expect(await historyOf(officer, id)).toHaveLength(1);
  // The correction decides nothing about the Membership.
  expect(await standingOf(officer, id)).toMatchObject({ category: 'regular', status: 'active' });
});

// The day is 11 Tahsas 2019, which is 2026-12-20.
test.for([
  { category: 'child', form: CHILD_FORM, unlike: ['2022-12-21', '2008-12-20'], like: '2008-12-21' },
  { category: 'candidate', form: TRANSFER, unlike: ['2022-12-21'], like: '2011-10-01' },
  { category: 'regular', form: PERMANENT_FORM, unlike: ['2008-12-21'], like: '2008-12-20' },
  { category: 'honorary', form: HONORARY_FORM, unlike: ['2022-12-21'], like: '2011-10-01' },
])('a $category Member has an age that the Form allows', async (example, { system }) => {
  const { category, form, unlike, like } = example;
  const officer = await signInWith(system, { role: 'hr_officer' });
  const { id } = await registerMember(officer, category === 'child' ? HANA : GUARDED, form);

  for (const date of unlike) {
    expect(await correct(officer, id, born(date)), date).toEqual(unlikeCategory);
  }
  expect(await correct(officer, id, born(like))).toBe(204);
});

test('a Special Regular Member became Regular at 18 or later, more than 20 years ago', async ({
  system,
}) => {
  const officer = await signInWith(system, { role: 'hr_officer' });
  const { id } = await registerMember(officer, bornOn(YONAS, '1970-01-01'), PERMANENT_FORM);
  await setCategory(system, id, 'special_regular', '2026-12-20');

  expect(await correct(officer, id, born('1988-12-21'))).toEqual(unlikeCategory);
  expect(await correct(officer, id, born('1988-12-19'))).toBe(204);
});

test('with an approximate birth date, a Regular Member is certainly 18', async ({ system }) => {
  const officer = await signInWith(system, { role: 'records_officer' });
  const { id } = await registerMember(officer, GUARDED, PERMANENT_FORM);

  // Some time in 2001 E.C., so 18 at the latest at the end of 2019.
  expect(await correct(officer, id, born('2009-03-10', 'year'))).toEqual(unlikeCategory);
  expect(await correct(officer, id, born('2008-03-09', 'year'))).toBe(204);
});

test('nothing is asked if the birth date stays, or of a Learner', async ({ system }) => {
  const officer = await signInWith(system, { role: 'records_officer' });
  const { id: member } = await registerMember(officer, GUARDED, PERMANENT_FORM);
  const wrong = born('2011-10-01');
  await correct(officer, member, wrong, { ageConfirmed: true });

  expect(await correct(officer, member, { givenName: 'Yohannes' })).toBe(204);
  expect(await correct(officer, member, { ...wrong, kebele: '7' })).toBe(204);

  const learner = await register(officer, HANA);
  expect(await correct(officer, learner, born('2024-01-01'))).toBe(204);
});

test('whatever is refused anyway is refused first, also if the age is confirmed', async ({
  system,
}) => {
  const officer = await signInWith(system, { role: 'records_officer' });
  const { id } = await registerMember(officer, YONAS, PERMANENT_FORM);

  for (const more of [{}, { ageConfirmed: true }]) {
    const attempt = (changes: object, others: object = {}) =>
      correct(officer, id, changes, { ...more, ...others });
    expect(await attempt(born('2011-10-01'))).toEqual([400, 'family.guardian_required']);
    expect(await attempt(born('2011-10-01'), { reason: null })).toEqual([
      400,
      'editing.reason_needed',
    ]);
    expect(await attempt(born('2011-10-01'), { version: 0 })).toEqual([
      409,
      'editing.changed_meanwhile',
    ]);
  }
  expect(await recordedBirth(officer, id)).toEqual(YONAS.personal.birthDate);
});

test('a Candidate who became one by turning 18 is 18', async ({ system }) => {
  const officer = await signInWith(system, { role: 'records_officer' });
  const { id } = await registerMember(officer, bornOn(HANA, '2008-12-21'), CHILD_FORM);
  system.clock.set('2026-12-21T09:00:00Z');
  await system.runDailyJobs();

  expect(await correct(officer, id, born('2011-10-01'))).toEqual(unlikeCategory);
  expect(await correct(officer, id, born('2005-10-01'))).toBe(204);
});
