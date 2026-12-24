import { afterAll, beforeAll, beforeEach, expect, test } from 'vitest';
import type { TestClient } from '../support/client.ts';
import {
  answerTo,
  leave,
  periodsOf,
  possible,
  readmission,
  record,
  signInAsHrHead,
  termination,
  toSpecialRegular,
} from '../support/decisions.ts';
import { ExampleImportModule } from '../support/example-import.ts';
import {
  CHILD_FORM,
  FIRST_SEMESTER,
  HONORARY_FORM,
  PERMANENT_FORM,
  registerMember,
  standingOf,
} from '../support/membership.ts';
import { bornOn, HANA, register, YONAS } from '../support/people.ts';
import { startTestSystem, type TestSystem } from '../support/system.ts';
import { signInWith } from '../support/users.ts';

/** Special Regular takes more than 20 Ethiopian years as a Regular Member. Today is 11 Tahsas 2019. */

const TODAY = '2026-12-20';
let system: TestSystem;
let officer: TestClient;
let head: TestClient;
beforeAll(async () => {
  system = await startTestSystem({ modules: [ExampleImportModule] });
  officer = await signInWith(system, { role: 'records_officer' });
  head = await signInAsHrHead(system);
});
beforeEach(() => system.clock.set(`${TODAY}T09:00:00Z`));
afterAll(() => system.stop());

/** Someone born in 1970 whose Forms, with the days on which they were filed, are imported. */
async function imported(...forms: [joinedOn: string, form: object][]): Promise<string> {
  const personId = await register(officer, bornOn(YONAS, '1970-01-01'));
  for (const [joinedOn, form] of forms) {
    const rows = [{ personId, joinedOn, form }];
    expect((await officer.post('/api/example-import', { rows })).status).toBe(201);
  }
  return personId;
}

test('20 years are not enough, and one more day is', async () => {
  // 11 Tahsas 1999.
  const id = await imported(['2006-12-20', PERMANENT_FORM]);
  const { memberNumber } = await standingOf(officer, id);

  expect(await possible(head, id, TODAY)).toMatchObject({ categories: [], regularYears: 20 });
  expect(await answerTo(head, id, toSpecialRegular(TODAY))).toEqual([
    409,
    'membership.regular_too_short',
  ]);
  expect((await possible(head, id, '2026-12-21')).categories).toEqual(['special_regular']);
  await record(head, id, toSpecialRegular('2026-12-21'));

  system.clock.set('2026-12-21T09:00:00Z');
  expect(await standingOf(officer, id)).toMatchObject({
    ...{ memberNumber, category: 'special_regular', status: 'active' },
  });
  expect(await periodsOf(head, id, 'category')).toEqual([
    ['regular', '2006-12-20', '2026-12-20'],
    ['special_regular', '2026-12-21', null],
  ]);
  // Only once.
  expect(await possible(head, id, '2026-12-21')).toMatchObject({
    categories: [],
    regularYears: null,
  });
});

test('the years as a Candidate do not count', async () => {
  const id = await imported(['2000-01-10', FIRST_SEMESTER], ['2010-01-10', PERMANENT_FORM]);

  expect((await possible(head, id, TODAY)).regularYears).toBe(16);
  expect(await answerTo(head, id, toSpecialRegular(TODAY))).toEqual([
    409,
    'membership.regular_too_short',
  ]);
});

test('time away from the school does not count, but a leave does', async () => {
  // Regular since 11 Tahsas 1998, and gone for 731 days, which moves the 20 years to 11 Tahsas 2020.
  const id = await imported(['2005-12-20', PERMANENT_FORM]);
  await record(
    head,
    id,
    leave('2007-01-01', '2008-01-01'),
    await termination(head, '2010-12-20'),
    readmission('2012-12-20', '2013-12-19'),
  );
  system.clock.set('2027-12-30T09:00:00Z');

  expect(await answerTo(head, id, toSpecialRegular('2027-12-21'))).toEqual([
    409,
    'membership.regular_too_short',
  ]);
  expect(await answerTo(head, id, toSpecialRegular('2027-12-22'))).toEqual([204]);
});

test('nobody but a Regular Member who is still there becomes Special Regular', async () => {
  const gone = await imported(['2000-01-10', PERMANENT_FORM]);
  await record(head, gone, await termination(head, '2026-12-01'));
  const members = [
    (await registerMember(officer, HANA, CHILD_FORM)).id,
    await imported(['2000-01-10', FIRST_SEMESTER]),
    await imported(['2000-01-10', HONORARY_FORM]),
    gone,
  ];

  for (const id of members) {
    expect((await possible(head, id, TODAY)).categories).toEqual([]);
    expect(await answerTo(head, id, toSpecialRegular(TODAY))).toEqual([
      409,
      'membership.category_not_possible',
    ]);
  }
});

test('no other Category can be decided', async () => {
  const id = await imported(['2000-01-10', PERMANENT_FORM]);

  for (const category of ['child', 'candidate', 'regular', 'honorary']) {
    expect(await answerTo(head, id, { ...toSpecialRegular(TODAY), category })).toEqual([
      400,
      'app.invalid_request',
    ]);
  }
});

test('the day follows the same rule as that of a Status', async () => {
  const id = await imported(['1996-01-10', FIRST_SEMESTER], ['2000-01-10', PERMANENT_FORM]);

  for (const [day, status, code] of [
    ['1995-01-10', 400, 'membership.before_joining'],
    ['1999-01-10', 409, 'membership.later_change'],
    ['2028-01-10', 400, 'membership.too_far_ahead'],
  ] as const) {
    expect(await answerTo(head, id, toSpecialRegular(day))).toEqual([status, code]);
  }
  // In the past, too: from 2 Tir 2012, a day after the 20 years.
  expect(await answerTo(head, id, toSpecialRegular('2020-01-12'))).toEqual([204]);
});
