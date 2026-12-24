import { expect } from 'vitest';
import {
  CHILD_FORM,
  CLERGY_FORM,
  fileForm,
  FIRST_SEMESTER,
  HONORARY_FORM,
  membershipOf,
  PERMANENT_FORM,
  registerMember,
  standingOf,
  TRANSFER,
} from '../support/membership.ts';
import { HANA, register, YONAS } from '../support/people.ts';
import { test } from '../support/test.ts';
import { CHILDREN, signInWith } from '../support/users.ts';

/** What each Form makes of someone. The test clock is at 11 Tahsas 2019. */

test.for([
  ['a Child Form', HANA, CHILD_FORM, 'C190001', 'child', 'active'],
  [
    'a Temporary Form after the first semester',
    YONAS,
    FIRST_SEMESTER,
    'Y190001',
    'candidate',
    'probation',
  ],
  ['a Temporary Form on transfer', YONAS, TRANSFER, 'Y190001', 'candidate', 'probation'],
  ['a Permanent Form', YONAS, PERMANENT_FORM, 'Y190001', 'regular', 'active'],
  ['a Permanent Form of a deacon', YONAS, CLERGY_FORM, 'Y190001', 'regular', 'probation'],
  ['an Honorary Form', YONAS, HONORARY_FORM, 'Y190001', 'honorary', 'active'],
] as const)(
  '%s gives the Category and Status of the spec, to a Learner and to a newcomer',
  async ([, person, form, memberNumber, category, status], { system }) => {
    const officer = await signInWith(system, { role: 'records_officer' });
    const learner = await register(officer, person);
    expect(await standingOf(officer, learner)).toEqual({
      memberNumber: null,
      category: null,
      status: null,
      isLearner: true,
    });

    expect(await fileForm(officer, learner, form)).toBe(memberNumber);
    const newcomer = await registerMember(officer, { ...person, givenName: 'Abel' }, form);

    const standing = { memberNumber, category, status, isLearner: false };
    expect(await standingOf(officer, learner)).toEqual(standing);
    expect(newcomer.memberNumber).toBe(memberNumber.replace('0001', '0002'));
    expect(await standingOf(officer, newcomer.id)).toEqual({
      ...standing,
      memberNumber: newcomer.memberNumber,
    });
  },
);

test('a Learner who files a Form keeps the same record', async ({ system }) => {
  const officer = await signInWith(system, { role: 'hr_officer' });
  const hana = await register(officer, HANA);
  const before = (await officer.get(`/api/people/${hana}`)).body;
  system.clock.advance({ days: 30 });

  const memberNumber = await fileForm(officer, hana, { ...CHILD_FORM, oldPaperId: ' WB/0417 ' });

  expect((await officer.get(`/api/people/${hana}`)).body).toEqual({
    ...before,
    memberNumber,
    category: 'child',
    status: 'active',
    isLearner: false,
  });
  expect((await officer.get('/api/people')).body.total).toBe(2);
  expect(await membershipOf(officer, hana)).toEqual({
    canFile: [],
    isOwn: false,
    membership: {
      memberNumber,
      joinedOn: '2027-01-19',
      oldPaperId: 'WB/0417',
      category: 'child',
      categorySince: '2027-01-19',
      status: 'active',
      statusSince: '2027-01-19',
      statusUntil: null,
      probationEndsOn: null,
      forms: [
        {
          id: expect.any(String),
          type: 'child',
          filedOn: '2027-01-19',
          completionVerified: null,
          formerSchool: null,
          letterReference: null,
          churchEducation: null,
          decisionReference: null,
        },
      ],
    },
  });
  // What the list shows.
  const { items } = (await officer.get('/api/people')).body;
  expect(items.find(({ id }: { id: string }) => id === hana)).toMatchObject({
    memberNumber,
    category: 'child',
    status: 'active',
    isLearner: false,
    sectionId: CHILDREN,
  });
});
