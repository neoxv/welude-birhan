import { expect } from 'vitest';
import { periodsOf } from '../support/decisions.ts';
import { membershipOf } from '../support/membership.ts';
import {
  HANA_ROW,
  importPeople,
  REGULAR_ROW,
  type TypedPerson,
  YONAS_ROW,
} from '../support/spreadsheets.ts';
import { test } from '../support/test.ts';
import { signInWith } from '../support/users.ts';

/**
 * Members keep the dates and the standing that they have on paper. Their Forms, decisions and
 * periods are those that would be on record if the system had always been there. Today is 2026-12-20,
 * which is 11 Tahsas 2019. The first day of 2010 is 2017-09-11, and of 2015 it is 2022-09-11. Of
 * "Regular since" the last day counts that it can have been, such as 2023-09-11 for 2015.
 */

type Period = [value: string, from: string, to: string | null];
interface Paper {
  row: TypedPerson;
  joinedOn: string;
  category: Period[];
  status: Period[];
  /** Type and day, the first one first. */
  forms: [string, string][];
  is?: object;
}

const child = { ...HANA_ROW, category: 'Child', yearJoined: '01/01/2015' };
/** Eighteen since 1 Meskerem 2018, which is 2025-09-11. */
const grown = { ...YONAS_ROW, category: 'Candidate', yearJoined: '01/01/2012' };
const regular = { ...REGULAR_ROW, yearJoined: '01/01/2010' };
const candidate = {
  ...{ ...REGULAR_ROW, category: 'Candidate', yearJoined: '01/01/2018' },
  ...{ believerDeclared: null, bylawsAccepted: null },
};
const veteran = { ...REGULAR_ROW, category: 'Special Regular', birthDate: '01/01/1960' };

const papers: Record<string, Paper> = {
  'a Child': {
    row: child,
    joinedOn: '2022-09-11',
    category: [['child', '2022-09-11', null]],
    status: [['active', '2022-09-11', null]],
    forms: [['child', '2022-09-11']],
  },
  'a Child on leave': {
    row: { ...child, status: 'On Leave', statusSince: '01/02/2019', statusUntil: '01/06/2019' },
    joinedOn: '2022-09-11',
    category: [['child', '2022-09-11', null]],
    status: [
      ['active', '2022-09-11', '2026-10-10'],
      ['on_leave', '2026-10-11', '2027-02-08'],
      ['active', '2027-02-09', null],
    ],
    forms: [['child', '2022-09-11']],
  },
  'a Candidate, who stays on Probation': {
    row: { ...candidate, completionVerified: 'No' },
    joinedOn: '2025-09-11',
    category: [['candidate', '2025-09-11', null]],
    status: [['probation', '2025-09-11', null]],
    forms: [['temporary', '2025-09-11']],
    is: { probationEndsOn: null, forms: [{ completionVerified: false }] },
  },
  'a Candidate from another school, whose three months are over': {
    row: {
      ...{ ...candidate, completionVerified: null },
      ...{ formerSchool: 'Example School', transferLetter: 'AD/1' },
    },
    joinedOn: '2025-09-11',
    category: [['candidate', '2025-09-11', null]],
    status: [['probation', '2025-09-11', null]],
    forms: [['temporary', '2025-09-11']],
    is: { probationEndsOn: '2025-12-09', forms: [{ formerSchool: 'Example School' }] },
  },
  'a Candidate who joined as a Child and is Active': {
    row: { ...grown, status: 'Active' },
    joinedOn: '2019-09-12',
    category: [
      ['child', '2019-09-12', '2025-09-10'],
      ['candidate', '2025-09-11', null],
    ],
    status: [['active', '2019-09-12', null]],
    forms: [['child', '2019-09-12']],
  },
  'a Regular Member from the year they joined': {
    row: { ...regular, oldPaperId: 'M/77/2010' },
    joinedOn: '2017-09-11',
    category: [['regular', '2017-09-11', null]],
    status: [['active', '2017-09-11', null]],
    forms: [['permanent', '2017-09-11']],
    is: { oldPaperId: 'M/77/2010' },
  },
  'a Regular Member of whom only the year is known, so the last day that it can have been': {
    row: REGULAR_ROW,
    joinedOn: '2018-09-10',
    category: [['regular', '2018-09-10', null]],
    status: [['active', '2018-09-10', null]],
    forms: [['permanent', '2018-09-10']],
  },
  'a Regular Member who was a Candidate first': {
    row: { ...regular, yearJoined: '01/01/2010', regularSince: '2015', completionVerified: 'No' },
    joinedOn: '2017-09-11',
    category: [
      ['candidate', '2017-09-11', '2023-09-10'],
      ['regular', '2023-09-11', null],
    ],
    status: [
      ['probation', '2017-09-11', '2023-09-10'],
      ['active', '2023-09-11', null],
    ],
    forms: [
      ['temporary', '2017-09-11'],
      ['permanent', '2023-09-11'],
    ],
  },
  'a Regular Member who joined as a Child': {
    row: { ...regular, yearJoined: '01/01/1998', regularSince: '2008' },
    joinedOn: '2005-09-11',
    category: [
      ['child', '2005-09-11', '2014-10-19'],
      ['candidate', '2014-10-20', '2016-09-09'],
      ['regular', '2016-09-10', null],
    ],
    status: [['active', '2005-09-11', null]],
    forms: [
      ['child', '2005-09-11'],
      ['permanent', '2016-09-10'],
    ],
  },
  'a suspended Regular Member': {
    row: {
      ...{ ...regular, status: 'Suspended', statusSince: '01/03/2019' },
      ...{ statusUntil: '30/06/2019', statusReason: 'Disturbed the choir', statusDecision: 'MC/4' },
    },
    joinedOn: '2017-09-11',
    category: [['regular', '2017-09-11', null]],
    status: [
      ['active', '2017-09-11', '2026-11-09'],
      ['suspended', '2026-11-10', '2027-03-09'],
      ['active', '2027-03-10', null],
    ],
    forms: [['permanent', '2017-09-11']],
  },
  'a deacon on the first Probation, though the six months are over': {
    row: { ...regular, status: 'Probation', churchEducation: 'C/12' },
    joinedOn: '2017-09-11',
    category: [['regular', '2017-09-11', null]],
    status: [['probation', '2017-09-11', null]],
    forms: [['permanent', '2017-09-11']],
    is: { probationEndsOn: '2018-03-09' },
  },
  'someone who was readmitted': {
    row: { ...regular, status: 'Probation', statusSince: '01/02/2019', statusDecision: 'MC/1' },
    joinedOn: '2017-09-11',
    category: [['regular', '2017-09-11', null]],
    status: [
      ['active', '2017-09-11', '2026-10-10'],
      ['probation', '2026-10-11', null],
    ],
    forms: [['permanent', '2017-09-11']],
  },
  'someone who has died': {
    row: {
      ...{ ...regular, status: 'Terminated' },
      ...{ statusSince: '01/01/2018', terminationReason: 'Death' },
    },
    joinedOn: '2017-09-11',
    category: [['regular', '2017-09-11', null]],
    status: [
      ['active', '2017-09-11', '2025-09-10'],
      ['terminated', '2025-09-11', null],
    ],
    forms: [['permanent', '2017-09-11']],
  },
  'a Special Regular Member, since a day that no paper tells': {
    row: { ...veteran, yearJoined: '01/01/1985', regularSince: '1990' },
    joinedOn: '1992-09-11',
    category: [
      ['candidate', '1992-09-11', '1998-09-09'],
      ['regular', '1998-09-10', '2026-12-19'],
      ['special_regular', '2026-12-20', null],
    ],
    status: [
      ['probation', '1992-09-11', '1998-09-09'],
      ['active', '1998-09-10', null],
    ],
    forms: [
      ['temporary', '1992-09-11'],
      ['permanent', '1998-09-10'],
    ],
  },
  'an Honorary Member': {
    row: { ...YONAS_ROW, category: 'Honorary', yearJoined: '01/01/2018', honoraryDecision: 'MC/9' },
    joinedOn: '2025-09-11',
    category: [['honorary', '2025-09-11', null]],
    status: [['active', '2025-09-11', null]],
    forms: [['honorary', '2025-09-11']],
  },
};

test.for(Object.entries(papers))('%s', async ([, paper], { system }) => {
  const officer = await signInWith(system, { role: 'hr_officer' });
  const records = await signInWith(system, { role: 'records_officer' });
  const { ids, answer } = await importPeople(records, paper.row);
  expect(answer.waiting).toEqual([]);

  const { membership } = await membershipOf(officer, ids[0]!);

  const forms = membership.forms.map(({ type, filedOn }: { type: string; filedOn: string }) => [
    ...[type, filedOn],
  ]);
  expect({
    joinedOn: membership.joinedOn,
    category: await periodsOf(officer, ids[0]!, 'category'),
    status: await periodsOf(officer, ids[0]!, 'status'),
    forms: forms.reverse(),
  }).toEqual({
    joinedOn: paper.joinedOn,
    category: paper.category,
    status: paper.status,
    forms: paper.forms,
  });
  if (paper.is) expect(membership).toMatchObject(paper.is);
});
