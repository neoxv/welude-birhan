import { readFileSync } from 'node:fs';
import { ImportProblemReason } from '@wbssms/shared/import';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import type { TestClient } from '../support/client.ts';
import { HANA, YONAS } from '../support/people.ts';
import {
  check,
  HANA_ROW,
  peopleFile,
  problemsOf,
  REGULAR_ROW,
  rowsOf,
  type TypedPerson,
  YONAS_ROW,
} from '../support/spreadsheets.ts';
import { startTestSystem, type TestSystem } from '../support/system.ts';
import { signInWith } from '../support/users.ts';

/** A row is judged by the rules of the register. Today is 11 Tahsas 2019. */

let system: TestSystem;
let officer: TestClient;
beforeAll(async () => {
  system = await startTestSystem();
  officer = await signInWith(system, { role: 'records_officer' });
});
afterAll(() => system.stop());

describe('someone whom registration refuses is refused by an import for the same reason', () => {
  const adult = (birthDate: object, more: object = {}) => ({
    ...YONAS,
    personal: { ...YONAS.personal, birthDate },
    ...more,
  });
  test.each<[string, request: object, row: TypedPerson, column: string]>([
    [
      'born in the future',
      adult({ date: '2027-09-12', precision: 'day' }),
      { ...YONAS_ROW, birthDate: '01/01/2020' },
      'birthDate',
    ],
    [
      'under 18 without a guardian',
      { ...HANA, family: {} },
      { ...HANA_ROW, ...noGuardian(), phone: '0922000001' },
      'guardianGivenName',
    ],
    [
      'perhaps still under 18',
      adult({ date: '2009-03-10', precision: 'year' }),
      { ...YONAS_ROW, birthDate: '2001' },
      'guardianGivenName',
    ],
    [
      'without any phone',
      { ...YONAS, contact: { phones: [] } },
      { ...YONAS_ROW, phone: null },
      'phone',
    ],
    [
      'with consent and no guardian',
      { ...YONAS, family: { consent: { method: 'written', givenOn: '2026-12-01' } } },
      { ...YONAS_ROW, consentMethod: 'On paper', consentDate: '01/01/2019' },
      'guardianGivenName',
    ],
    [
      'with consent given tomorrow',
      { ...HANA, family: { ...HANA.family, consent: { method: 'phone', givenOn: '2026-12-21' } } },
      { ...HANA_ROW, consentMethod: 'By phone', consentDate: '12/04/2019' },
      'consentDate',
    ],
    [
      'too young for the Section that was chosen',
      {
        ...HANA,
        personal: { ...HANA.personal, birthDate: { date: '2025-01-01', precision: 'day' } },
        sectionId: '6f0c1f0e-3f0a-4a53-9d0b-0d6c3f1f0001',
      },
      { ...HANA_ROW, birthDate: '23/04/2017', section: 'Children' },
      'section',
    ],
  ])('%s', async (_who, request, row, column) => {
    const { status, body } = await officer.post('/api/people', request);
    expect(status).toBe(400);

    expect(await problemsOf(officer, row)).toEqual([[`${column} ${body.code}`]]);
    expect(textOf('en', body.code)).toBeTruthy();
  });
});

test('what registration accepts is ready, and what the profile will lack is named', async () => {
  const { id } = await check(officer, peopleFile(YONAS_ROW, HANA_ROW));
  const rows = await rowsOf(officer, id);
  const registered = await officer.post('/api/people', HANA);
  const { missing } = (await officer.get(`/api/people/${registered.body.id}`)).body;

  expect(rows.map(({ state }) => state)).toEqual(['ready', 'ready']);
  expect(rows[1].missing).toEqual(missing);
  expect(rows[1].missing).toContain('consent');
});

const candidate = {
  ...REGULAR_ROW,
  category: 'Candidate',
  believerDeclared: null,
  bylawsAccepted: null,
};
const child = { ...HANA_ROW, category: 'Child', yearJoined: '2015' };
/** 18 on 1 Meskerem 1998, so Regular from then on at the earliest. */
const veteran = { ...REGULAR_ROW, birthDate: '01/01/1960', category: 'Special Regular' };
const suspended = {
  status: 'Suspended',
  statusSince: '01/03/2019',
  statusUntil: '01/06/2019',
  statusReason: 'Repeated absence',
  statusDecision: 'MC/3/2019',
};

test.each<[string, TypedPerson]>([
  ['a Child', child],
  [
    'a Child who joined in the year of turning four',
    { ...child, birthDate: '10/12/2009', yearJoined: '2013' },
  ],
  ['a Child on leave', { ...child, status: 'On Leave', statusSince: '2019' }],
  ['a Candidate', candidate],
  [
    'a Candidate from another school',
    {
      ...candidate,
      completionVerified: null,
      formerSchool: 'Example School',
      transferLetter: 'A/1',
    },
  ],
  [
    'a Candidate who joined as a Child and is Active',
    { ...candidate, birthDate: '01/01/2000', yearJoined: '2012', status: 'Active' },
  ],
  ['a Regular Member', REGULAR_ROW],
  [
    'a Regular Member who joined as a Child',
    { ...REGULAR_ROW, yearJoined: '1998', regularSince: '2008' },
  ],
  ['a deacon on Probation', { ...REGULAR_ROW, status: 'Probation', churchEducation: 'C/12' }],
  ['a Regular Member who is suspended', { ...REGULAR_ROW, ...suspended }],
  [
    'someone readmitted',
    { ...REGULAR_ROW, status: 'Probation', statusSince: '02/2019', statusDecision: 'MC/1' },
  ],
  [
    'someone who died',
    { ...REGULAR_ROW, status: 'Terminated', statusSince: '2018', terminationReason: 'Death' },
  ],
  [
    'someone who left in the year in which they became Regular',
    {
      ...{ ...REGULAR_ROW, regularSince: '2016' },
      ...{ status: 'Terminated', statusSince: '2016', terminationReason: 'Death' },
    },
  ],
  [
    'someone who left for another school',
    {
      ...REGULAR_ROW,
      status: 'Terminated',
      statusSince: '2018',
      terminationReason: 'Transfer-out',
      statusDecision: 'MC/2',
      terminationLetter: 'L/2',
    },
  ],
  ['a Special Regular Member', { ...veteran, yearJoined: '1990' }],
  [
    'a Special Regular Member who joined young',
    { ...veteran, birthDate: '01/01/1975', yearJoined: '1985', regularSince: '1997' },
  ],
  [
    'an Honorary Member',
    { ...YONAS_ROW, category: 'Honorary', yearJoined: '2018', honoraryDecision: 'MC/9' },
  ],
  ['a completion without proof', { ...REGULAR_ROW, completionVerified: 'No' }],
])('accepts %s', async (_who, row) => {
  expect(await problemsOf(officer, row)).toEqual([[]]);
});

test.each<[string, TypedPerson, string[]]>([
  [
    'a Member without the year',
    { ...REGULAR_ROW, yearJoined: null },
    ['yearJoined import.missing'],
  ],
  [
    'someone who joined next year',
    { ...REGULAR_ROW, yearJoined: '2020' },
    ['yearJoined membership.joined_in_future'],
  ],
  [
    'someone who joined before turning four',
    { ...child, yearJoined: '2012' },
    ['yearJoined membership.too_young'],
  ],
  [
    'a Child who is an adult',
    {
      ...child,
      ...REGULAR_ROW,
      category: 'Child',
      believerDeclared: null,
      bylawsAccepted: null,
      completionVerified: null,
    },
    ['yearJoined membership.child_form_of_adult'],
  ],
  [
    'a Regular Member under 18',
    {
      ...child,
      category: 'Regular',
      regularSince: '2018',
      believerDeclared: 'Yes',
      bylawsAccepted: 'Yes',
    },
    ['regularSince membership.permanent_form_of_child'],
  ],
  [
    'a Regular Member who joined under 18 and does not say more',
    { ...REGULAR_ROW, yearJoined: '1998' },
    ['regularSince membership.regular_since_needed'],
  ],
  [
    'Regular before joining',
    { ...REGULAR_ROW, regularSince: '2009' },
    ['regularSince membership.before_joining'],
  ],
  [
    'Regular from next year',
    { ...REGULAR_ROW, regularSince: '2020' },
    ['regularSince membership.not_yet'],
  ],
  [
    'a Regular Member without the declaration',
    { ...REGULAR_ROW, believerDeclared: null, bylawsAccepted: 'No' },
    ['believerDeclared membership.detail_needed', 'bylawsAccepted membership.not_confirmed'],
  ],
  [
    'Special Regular after 20 years less some months',
    { ...veteran, yearJoined: '1999' },
    ['yearJoined membership.regular_too_short'],
  ],
  [
    'Special Regular who was a Candidate for long',
    { ...veteran, yearJoined: '1990', regularSince: '2005' },
    ['regularSince membership.regular_too_short'],
  ],
  [
    'Honorary without a decision',
    { ...YONAS_ROW, category: 'Honorary', yearJoined: '2018' },
    ['honoraryDecision membership.detail_needed'],
  ],
  [
    'a transfer without its letter',
    { ...candidate, formerSchool: 'Example School' },
    ['transferLetter membership.detail_needed'],
  ],
  [
    'an adult Candidate who is Active',
    { ...candidate, status: 'Active' },
    ['status membership.candidate_not_active'],
  ],
  [
    'a leave without a beginning',
    { ...child, status: 'On Leave' },
    ['statusSince membership.detail_needed'],
  ],
  [
    'a leave that is over',
    { ...child, status: 'On Leave', statusSince: '2018', statusUntil: '01/01/2019' },
    ['statusUntil membership.status_ended'],
  ],
  [
    'a leave until a day that is most likely a slip',
    { ...child, status: 'On Leave', statusSince: '2018', statusUntil: '01/01/2025' },
    ['statusUntil membership.ends_too_late'],
  ],
  [
    'Terminated before becoming Regular',
    {
      ...{ ...REGULAR_ROW, regularSince: '2018' },
      ...{ status: 'Terminated', statusSince: '2016', terminationReason: 'Death' },
    },
    ['statusSince membership.category_changed_later'],
  ],
  [
    'a suspension without anything',
    { ...REGULAR_ROW, status: 'Suspended' },
    [
      'statusDecision membership.detail_needed',
      'statusReason membership.detail_needed',
      'statusSince membership.detail_needed',
      'statusUntil membership.detail_needed',
    ],
  ],
  [
    'Terminated without a reason',
    { ...REGULAR_ROW, status: 'Terminated', statusSince: '2018' },
    ['terminationReason membership.detail_needed'],
  ],
  [
    'Terminated without the references',
    {
      ...REGULAR_ROW,
      status: 'Terminated',
      statusSince: '2018',
      terminationReason: 'Transfer-out',
    },
    ['statusDecision membership.detail_needed', 'terminationLetter membership.detail_needed'],
  ],
  [
    'a readmission without a decision',
    { ...REGULAR_ROW, status: 'Probation', statusSince: '2019' },
    ['statusDecision membership.detail_needed'],
  ],
  [
    'a Learner with a Status',
    { ...YONAS_ROW, status: 'Active', oldPaperId: '12' },
    ['oldPaperId import.only_for_members', 'status import.only_for_members'],
  ],
  [
    'a Child with a declaration',
    { ...child, bylawsAccepted: 'Yes' },
    ['bylawsAccepted import.not_for_category'],
  ],
  [
    'an Active Member with a reason of termination',
    { ...REGULAR_ROW, terminationReason: 'Death' },
    ['terminationReason import.not_for_status'],
  ],
])('refuses %s', async (_who, row, problems) => {
  const [found] = await problemsOf(officer, row);
  expect([...found!].sort()).toEqual(problems);
  for (const problem of found!) {
    const code = problem.split(' ')[1]!;
    expect([textOf('en', code), textOf('am', code)]).toEqual([
      expect.any(String),
      expect.any(String),
    ]);
  }
});

test('a completion that nobody proved is accepted and marked', async () => {
  const { id } = await check(
    officer,
    peopleFile(
      { ...REGULAR_ROW, completionVerified: 'No' },
      { ...candidate, givenName: 'Tigist', completionVerified: null },
      { ...candidate, givenName: 'Lidya', formerSchool: 'Example School', transferLetter: 'A/1' },
      { ...child, givenName: 'Eleni' },
      { ...REGULAR_ROW, givenName: 'Ruth' },
    ),
  );

  const rows = await rowsOf(officer, id);
  expect(rows.map(({ problems, notices }) => [problems, notices])).toEqual([
    [[], ['not_verified']],
    [[], ['not_verified']],
    [[], []],
    [[], []],
    [[], []],
  ]);
});

test('every reason has a text in both languages', () => {
  for (const reason of ImportProblemReason.options) {
    expect([textOf('en', `import.${reason}`), textOf('am', `import.${reason}`)], reason).toEqual([
      expect.any(String),
      expect.any(String),
    ]);
  }
});

function noGuardian(): TypedPerson {
  return {
    guardianGivenName: null,
    guardianFatherName: null,
    guardianGrandfatherName: null,
    guardianPhone: null,
  };
}

function textOf(language: 'en' | 'am', code: string): string | undefined {
  const [area, reason = ''] = code.split('.');
  const file = `../../../../packages/shared/locales/${language}/${area}.json`;
  const texts = JSON.parse(readFileSync(new URL(file, import.meta.url), 'utf8'));
  return texts.errors[reason];
}
