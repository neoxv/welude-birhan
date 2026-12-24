import { expect } from 'vitest';
import { listed } from '../support/follow-up.ts';
import { membershipOf, standingOf } from '../support/membership.ts';
import { counts, rowsOf as rowsIn, summary, sumsOf, totals } from '../support/reports.ts';
import { ADULTS } from '../support/settings.ts';
import {
  HANA_ROW,
  importPeople,
  REGULAR_ROW,
  type TypedPerson,
  YONAS_ROW,
} from '../support/spreadsheets.ts';
import { test } from '../support/test.ts';
import { CHILDREN, signInWith, YOUTH } from '../support/users.ts';

/** What the rest of the system makes of people who came from a file. */

/** Joined as a Child in 2015, and has turned 18 since. */
const GROWN: TypedPerson = {
  ...{ ...HANA_ROW, birthDate: '01/01/2001', phone: '0922000001', yearJoined: '01/01/2015' },
  category: 'Child',
};

test('a Child on paper who is 18 becomes a Candidate from the birthday on, as a paper would say', async ({
  system,
}) => {
  const officer = await signInWith(system, { role: 'records_officer' });
  const asCandidate = {
    ...{ ...GROWN, givenName: 'Liya', category: 'Candidate', status: 'Active' },
    ...{ phone: '0922000002', completionVerified: 'Yes' },
  };
  const { ids } = await importPeople(officer, GROWN, asCandidate);
  const [hana, liya] = ids as [string, string];
  expect((await standingOf(officer, hana)).category).toBe('child');
  // Both still owe the Permanent Form.
  expect((await listed(officer, 'turned-18')).toSorted()).toEqual([hana, liya].toSorted());

  await system.runDailyJobs();

  const became = (await membershipOf(officer, hana)).membership;
  expect(became).toMatchObject({
    ...{ category: 'candidate', categorySince: '2026-09-11', status: 'active' },
    statusSince: '2022-09-11',
  });
  const { categorySince, statusSince } = (await membershipOf(officer, liya)).membership;
  expect({ categorySince, statusSince }).toEqual({
    categorySince: became.categorySince,
    statusSince: became.statusSince,
  });
  expect(await listed(officer, 'turned-18')).toHaveLength(2);
});

test('a Child of whom only the year of birth is known waits for an officer', async ({ system }) => {
  const officer = await signInWith(system, { role: 'records_officer' });
  const { ids } = await importPeople(officer, { ...GROWN, birthDate: '2000' });

  await system.runDailyJobs();

  expect((await standingOf(officer, ids[0]!)).category).toBe('child');
  expect(await listed(officer, 'birth-dates')).toEqual(ids);
});

test('someone who was put into another Section than their age says is listed', async ({
  system,
}) => {
  const officer = await signInWith(system, { role: 'records_officer' });
  const { ids } = await importPeople(officer, { ...YONAS_ROW, section: 'Children' }, REGULAR_ROW);
  const head = await signInWith(system, { role: 'hr_head' });
  expect(await listed(head, 'sections')).toEqual([ids[0]]);
});

test('reports count Members from the day they joined, and Learners from the import', async ({
  system,
}) => {
  const officer = await signInWith(system, { role: 'records_officer' });
  await importPeople(officer, YONAS_ROW, HANA_ROW, REGULAR_ROW);
  const hr = await signInWith(system, { role: 'hr_officer' });

  const today = await summary(hr);
  // Neither of the guardians counts.
  expect(counts(today.total)).toEqual([1, 0, 2]);
  expect(rowsIn(today.byCategory)).toEqual({ regular: [1, 0, 0], null: [0, 0, 2] });
  expect(rowsIn(today.bySection)).toEqual({ [CHILDREN]: [0, 0, 1], [YOUTH]: [1, 0, 1] });
  const before = await summary(hr, { day: '2026-12-19' });
  // Nobody knows in which Section they were before the import.
  expect(rowsIn(before.bySection)).toEqual({ null: [1, 0, 0] });
  for (const report of [today, before]) {
    for (const sum of sumsOf(report)) expect(sum).toEqual(counts(report.total));
  }
  expect(counts((await summary(hr, { day: '2018-09-09' })).total)).toEqual([0, 0, 0]);

  const auditor = await signInWith(system, { role: 'auditor' });
  expect(await totals(auditor)).toEqual(today);
  const head = await signInWith(system, { role: 'section_head', sectionId: ADULTS });
  expect(counts((await summary(head)).total)).toEqual([0, 0, 0]);
});
