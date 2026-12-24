import { describe, expect } from 'vitest';
import { auditEntries } from '../support/audit.ts';
import type { TestClient } from '../support/client.ts';
import {
  decide as decideAbout,
  leave,
  periodsOf,
  record,
  signInAsHrHead,
} from '../support/decisions.ts';
import { familyOf } from '../support/family.ts';
import {
  CHILD_FORM,
  fileForm,
  FIRST_SEMESTER,
  membershipOf,
  PERMANENT_FORM,
  standingOf,
} from '../support/membership.ts';
import { bornOn, HANA, register, YONAS } from '../support/people.ts';
import {
  check,
  commit,
  decide,
  HANA_ROW,
  importPeople,
  peopleFile,
  REGULAR_ROW,
  rowsOf,
  type TypedPerson,
  YONAS_ROW,
} from '../support/spreadsheets.ts';
import type { TestSystem } from '../support/system.ts';
import { test } from '../support/test.ts';
import { signInWith } from '../support/users.ts';

/** Who is whom, by the officer's answers and by the register at the moment of the commit. */

const signIn = (system: TestSystem) => signInWith(system, { role: 'records_officer' });
const profileOf = async (officer: TestClient, id: string) =>
  (await officer.get(`/api/people/${id}`)).body;
const total = async (officer: TestClient) =>
  (await officer.post('/api/people/search', { page: 1 })).body.total as number;
const rowOf = async (officer: TestClient, batchId: string, number: number) =>
  (await rowsOf(officer, batchId)).find((row) => row.number === number);
const guardianIdOf = async (officer: TestClient, childId: string) =>
  (await familyOf(officer, childId)).relatives[0].personId as string;

/** Meron of `REGULAR_ROW`, as a Learner on record. */
const MERON = {
  ...bornOn(YONAS, '1996-10-20'),
  ...{ givenName: 'Meron', fatherName: 'Kebede', grandfatherName: 'Assefa' },
  contact: { phones: ['0944 00 00 01'] },
};
/** The guardian of `HANA_ROW`, with a row of her own. */
const SARA_ROW: TypedPerson = {
  ...{ ...REGULAR_ROW, phone: '0933000001', birthDate: '10/02/1975' },
  ...{ givenName: 'Sara', fatherName: 'Girma', grandfatherName: 'Wolde' },
};
const DANIEL_ROW = { ...HANA_ROW, givenName: 'Daniel', birthDate: '21/01/2011' };

describe('the same person as someone in the register', () => {
  test('is not added, and nothing on record changes', async ({ system }) => {
    const officer = await signIn(system);
    const yonas = await register(officer, YONAS);
    const [before, people] = [await profileOf(officer, yonas), await total(officer)];
    const row = { ...YONAS_ROW, otherPhone: '0911777777', subCity: 'Bole' };
    const { id } = await check(officer, peopleFile(row));

    expect((await decide(officer, id, 2, 'same')).status).toBe(204);
    const { commit: saved } = await commit(officer, id);

    expect(saved).toMatchObject({ rows: 1, registered: 0, onRecord: 1 });
    expect(await profileOf(officer, yonas)).toEqual(before);
    expect(await total(officer)).toBe(people);
    expect(await rowOf(officer, id, 2)).toMatchObject({
      state: 'committed',
      committed: { personId: yonas, outcome: 'on_record' },
    });
  });

  // Each time, the two dates can be the same day.
  test.for<TypedPerson>([
    { yearJoined: '05/03/2010', statusSince: '2010' },
    { yearJoined: '2010', statusSince: '05/03/2010' },
    { yearJoined: '05/03/2010', regularSince: '01/06/2012', statusSince: '2012' },
    { yearJoined: '05/03/2010', regularSince: '2012', statusSince: '06/2012' },
  ])('needs no decision to be Active since the Form %o', async (dates, { system }) => {
    const officer = await signIn(system);
    const meron = await register(officer, MERON);
    const { id } = await check(officer, peopleFile({ ...REGULAR_ROW, ...dates }));
    await decide(officer, id, 2, 'same');

    await commit(officer, id);

    expect(await rowOf(officer, id, 2)).toMatchObject({ state: 'committed', problems: [] });
    expect(await standingOf(officer, meron)).toMatchObject({ status: 'active' });
  });

  test('nor does an Honorary Member who joined in the year of that day', async ({ system }) => {
    const officer = await signIn(system);
    const meron = await register(officer, MERON);
    const honorary = {
      ...{ category: 'Honorary', yearJoined: '2010', honoraryDecision: 'MC/1' },
      ...{ statusSince: '13/10/2010', believerDeclared: null, bylawsAccepted: null },
      completionVerified: null,
    };
    const { id } = await check(officer, peopleFile({ ...REGULAR_ROW, ...honorary }));
    await decide(officer, id, 2, 'same');

    await commit(officer, id);

    expect(await rowOf(officer, id, 2)).toMatchObject({ state: 'committed', problems: [] });
    // 13 Sane 2010, the day that is known.
    expect((await membershipOf(officer, meron)).membership).toMatchObject({
      ...{ category: 'honorary', status: 'active', statusSince: '2018-06-20' },
    });
  });

  test('who would still be on Probation enters so, and the HR Head goes on', async ({ system }) => {
    const officer = await signIn(system);
    const meron = await register(officer, MERON);
    const clergy = { ...REGULAR_ROW, yearJoined: '2018', churchEducation: 'C/1' };
    const { id } = await check(officer, peopleFile(clergy, { ...clergy, status: 'Probation' }));
    await decide(officer, id, 2, 'same');
    await commit(officer, id, [2]);
    expect((await rowOf(officer, id, 2)).problems).toEqual([
      { column: 'status', code: 'import.needs_decision' },
    ]);

    await decide(officer, id, 2, 'leave out');
    await decide(officer, id, 3, 'same');
    expect((await commit(officer, id, [3])).commit).toMatchObject({ onRecord: 1 });
    expect(await standingOf(officer, meron)).toMatchObject({ status: 'probation' });
  });

  test('becomes the Member they are on paper, if Forms say so', async ({ system }) => {
    const officer = await signIn(system);
    const meron = await register(officer, MERON);
    const { id } = await check(officer, peopleFile(REGULAR_ROW));
    await decide(officer, id, 2, 'same');

    await commit(officer, id);

    expect(await profileOf(officer, meron)).toMatchObject({
      ...{ memberNumber: 'Y100001', category: 'regular', status: 'active', isLearner: false },
    });
  });

  const byDecision: [string, TypedPerson][] = [
    ['On Leave', { status: 'On Leave', statusSince: '01/02/2019' }],
    [
      'Suspended',
      {
        ...{ status: 'Suspended', statusSince: '01/02/2019', statusUntil: '01/08/2019' },
        ...{ statusReason: 'Disturbed the choir', statusDecision: 'MC/4' },
      },
    ],
    ['Terminated', { status: 'Terminated', statusSince: '2018', terminationReason: 'Death' }],
    ['readmitted', { status: 'Probation', statusSince: '01/02/2019', statusDecision: 'MC/1' }],
    ['Active by a decision', { statusSince: '2015', statusDecision: 'MC/99' }],
    ['Active for a reason', { statusReason: 'The suspension was lifted' }],
    ['Active again since later', { statusSince: '01/01/2015' }],
  ];
  test.for(byDecision)(
    'who would be %s goes back, because that is for the HR Head',
    async ([, standing], { system }) => {
      const officer = await signIn(system);
      const meron = await register(officer, MERON);
      const { id } = await check(officer, peopleFile({ ...REGULAR_ROW, ...standing }));
      await decide(officer, id, 2, 'same');

      const answer = await commit(officer, id);

      expect(answer).toEqual({ commit: null, before: 0, waiting: [{ number: 2, state: 'error' }] });
      expect((await rowOf(officer, id, 2)).problems).toEqual([
        { column: 'status', code: 'import.needs_decision' },
      ]);
      expect(await profileOf(officer, meron)).toMatchObject({
        ...{ isLearner: true, memberNumber: null },
      });
    },
  );

  test('keeps the standing of a Member, whatever the file says', async ({ system }) => {
    const officer = await signIn(system);
    const meron = await register(officer, MERON);
    await fileForm(officer, meron, FIRST_SEMESTER);
    const before = await standingOf(officer, meron);
    const { id } = await check(officer, peopleFile(REGULAR_ROW));
    await decide(officer, id, 2, 'same');

    expect((await commit(officer, id)).commit).toMatchObject({ registered: 0, onRecord: 1 });
    expect(await standingOf(officer, meron)).toEqual(before);
  });

  test('is registered on the same record if they were only a guardian', async ({ system }) => {
    const officer = await signIn(system);
    const sara = await guardianIdOf(officer, await register(officer, HANA));
    const { id } = await check(officer, peopleFile({ ...SARA_ROW, otherPhone: '0911777777' }));
    await decide(officer, id, 2, 'same');

    expect((await commit(officer, id)).commit).toMatchObject({ registered: 1 });
    expect(await profileOf(officer, sara)).toMatchObject({
      ...{ category: 'regular', personal: { gender: 'female' } },
      contact: { phones: ['+251933000001', '+251911777777'] },
    });
  });
});

test('somebody else is added, and nobody is asked about the two again', async ({ system }) => {
  const officer = await signIn(system);
  const yonas = await register(officer, YONAS);
  const { id } = await check(officer, peopleFile(YONAS_ROW));
  await decide(officer, id, 2, 'other');

  expect((await commit(officer, id)).commit).toMatchObject({ registered: 1 });

  const { personId } = (await rowOf(officer, id, 2)).committed;
  const decided = await auditEntries(system, 'duplicates.not_duplicate');
  expect(decided.map(({ person_id }) => person_id).sort()).toEqual([yonas, personId].sort());
});

describe('a row', () => {
  test('that is left out stays out, until it is taken back', async ({ system }) => {
    const officer = await signIn(system);
    const { id } = await check(officer, peopleFile(YONAS_ROW, REGULAR_ROW));
    await decide(officer, id, 2, 'leave out');

    expect((await officer.get(`/api/import/batches/${id}`)).body).toMatchObject({
      ...{ readyRows: [3], counts: { leftOut: 1, ready: 1 } },
    });
    const answer = await commit(officer, id, [2, 3]);
    expect(answer.waiting).toEqual([{ number: 2, state: 'left_out' }]);

    await decide(officer, id, 2, 'other');
    expect((await commit(officer, id, [2])).commit).toMatchObject({ rows: 1 });
  });

  test('with one of two questions open is not ready', async ({ system }) => {
    const officer = await signIn(system);
    await register(officer, YONAS);
    const { id } = await check(officer, peopleFile(YONAS_ROW, YONAS_ROW));
    const { duplicates } = await rowOf(officer, id, 3);
    expect(duplicates).toHaveLength(2);

    await officer.put(`/api/import/batches/${id}/rows/3/decision`, {
      ...{ leaveOut: false, answers: [{ id: duplicates[0].id, answer: 'other' }] },
    });

    expect(await rowOf(officer, id, 3)).toMatchObject({
      state: 'duplicate',
      duplicates: [{ answer: 'other' }, { answer: null }],
    });
  });

  test('that is committed cannot be decided about any more', async ({ system }) => {
    const officer = await signIn(system);
    const { batchId } = await importPeople(officer, YONAS_ROW);
    const { status, body } = await decide(officer, batchId, 2, 'leave out');
    expect([status, body.code]).toEqual([409, 'import.already_committed']);
  });

  test('is refused answers that make no sense', async ({ system }) => {
    const officer = await signIn(system);
    await register(officer, YONAS);
    await register(officer, YONAS);
    const { id } = await check(officer, peopleFile(YONAS_ROW, HANA_ROW));
    const answer = async (number: number, ...answers: object[]) => {
      const path = `/api/import/batches/${id}/rows/${number}/decision`;
      const { status, body } = await officer.put(path, { leaveOut: false, answers });
      return [status, body?.code];
    };

    const [one, two] = (await rowOf(officer, id, 2)).duplicates;
    const both = [one, two].map((question) => ({ id: question.id, answer: 'same' }));
    expect(await answer(2, ...both)).toEqual([400, 'import.same_as_two']);
    expect(await answer(3, both[0]!)).toEqual([400, 'import.no_such_question']);
    expect(await answer(99)).toEqual([404, 'import.row_not_found']);
  });
});

test('the same person in two rows is added once, as the Member they are', async ({ system }) => {
  const officer = await signIn(system);
  const { givenName, fatherName, grandfatherName, gender, birthDate, phone } = REGULAR_ROW;
  const learner = { givenName, fatherName, grandfatherName, gender, birthDate, phone };
  const { id } = await check(officer, peopleFile(learner, REGULAR_ROW));
  await decide(officer, id, 3, 'same');

  expect((await commit(officer, id)).commit).toMatchObject({ rows: 2, registered: 1, onRecord: 1 });

  const [first, second] = await rowsOf(officer, id);
  expect(first.committed.personId).toBe(second.committed.personId);
  const profile = await profileOf(officer, first.committed.personId);
  expect(profile).toMatchObject({ memberNumber: 'Y100001' });
});

test('the log tells of whom somebody was said to be the same, and of whom not any more', async ({
  system,
}) => {
  const officer = await signIn(system);
  const yonas = await register(officer, YONAS);
  const sara = await guardianIdOf(officer, await register(officer, HANA));
  const daniel = { ...DANIEL_ROW, guardianPhone: '0933999999' };
  const { id } = await check(officer, peopleFile(YONAS_ROW, daniel));
  for (const answer of ['same', 'same', 'other', 'same', 'leave out'] as const) {
    await decide(officer, id, 2, answer);
  }
  await decide(officer, id, 3, 'same');

  const said = (await auditEntries(system)).filter(({ action }) =>
    action.startsWith('import.same_'),
  );
  const about = (action: string) => ({
    ...{ action, person_id: yonas, record_id: yonas },
    details: { import: id, row: 2 },
  });
  expect(said).toMatchObject([
    about('import.same_person'),
    about('import.same_person_taken_back'),
    about('import.same_person'),
    about('import.same_person_taken_back'),
    { action: 'import.same_guardian', person_id: sara, details: { import: id, row: 3 } },
  ]);
});

test('answers that contradict each other send the rows back', async ({ system }) => {
  const officer = await signIn(system);
  const { id } = await check(officer, peopleFile(YONAS_ROW, YONAS_ROW, YONAS_ROW));
  await decide(officer, id, 3, 'same');
  // The same as the first, but not as the second, who is the first.
  await decide(officer, id, 4, ({ row }) => (row!.number === 2 ? 'same' : 'other'));

  const { commit: saved, waiting } = await commit(officer, id);

  expect(saved).toBeNull();
  expect(waiting).toHaveLength(3);
  expect((await rowOf(officer, id, 4)).problems).toEqual([
    { column: null, code: 'import.answers_disagree' },
  ]);
  // Other answers make them ready again.
  for (const number of [2, 3, 4]) await decide(officer, id, number, 'same');
  expect((await commit(officer, id)).commit).toMatchObject({ rows: 3, registered: 1 });
});

describe('since the check', () => {
  test('someone alike was registered, so the officer is asked', async ({ system }) => {
    const officer = await signIn(system);
    const { id } = await check(officer, peopleFile(YONAS_ROW, REGULAR_ROW));
    const yonas = await register(officer, YONAS);

    const answer = await commit(officer, id, [2, 3]);

    expect(answer).toMatchObject({
      commit: { rows: 1 },
      waiting: [{ number: 2, state: 'duplicate' }],
    });
    expect((await rowOf(officer, id, 2)).duplicates).toMatchObject([
      { about: 'person', person: { id: yonas }, answer: null },
    ]);
    await decide(officer, id, 2, 'same');
    expect((await commit(officer, id)).commit).toMatchObject({ registered: 0, onRecord: 1 });
  });

  test('the same old paper ID was given to somebody else', async ({ system }) => {
    const officer = await signIn(system);
    const { id } = await check(officer, peopleFile({ ...REGULAR_ROW, oldPaperId: 'P-12/3' }));
    const yonas = await register(officer, YONAS);
    await fileForm(officer, yonas, { ...FIRST_SEMESTER, oldPaperId: 'p 12 3' });

    await commit(officer, id);

    expect((await rowOf(officer, id, 2)).duplicates).toMatchObject([
      { reasons: ['old_paper_id'], person: { id: yonas } },
    ]);
  });

  test('also if the row is a Learner on record', async ({ system }) => {
    const officer = await signIn(system);
    const meron = await register(officer, MERON);
    const { id } = await check(officer, peopleFile({ ...REGULAR_ROW, oldPaperId: 'P-12/3' }));
    await decide(officer, id, 2, 'same');
    const kidus = await register(officer, { ...bornOn(YONAS, '1990-10-20'), givenName: 'Kidus' });
    await fileForm(officer, kidus, { ...FIRST_SEMESTER, oldPaperId: 'p 12 3' });

    expect((await commit(officer, id)).waiting).toEqual([{ number: 2, state: 'duplicate' }]);

    expect((await standingOf(officer, meron)).memberNumber).toBeNull();
    expect((await rowOf(officer, id, 2)).duplicates).toMatchObject([
      { person: { id: meron }, answer: 'same' },
      { reasons: ['old_paper_id'], person: { id: kidus }, answer: null },
    ]);
    await decide(officer, id, 2, ({ person }) => (person!.id === meron ? 'same' : 'other'));
    expect((await commit(officer, id)).commit).toMatchObject({ onRecord: 1 });
    expect((await standingOf(officer, meron)).memberNumber).not.toBeNull();
  });

  test('the number that was typed as an old paper ID became a Member Number', async ({
    system,
  }) => {
    const officer = await signIn(system);
    const { id, readyRows } = await check(
      officer,
      peopleFile({ ...REGULAR_ROW, oldPaperId: 'Y190001' }),
    );
    expect(readyRows).toEqual([2]);
    const kidus = await register(officer, { ...bornOn(YONAS, '1996-10-20'), givenName: 'Kidus' });
    expect(await fileForm(officer, kidus, FIRST_SEMESTER)).toBe('Y190001');

    expect((await commit(officer, id)).waiting).toEqual([{ number: 2, state: 'duplicate' }]);

    expect((await rowOf(officer, id, 2)).duplicates).toMatchObject([
      { reasons: ['member_number'], person: { id: kidus } },
    ]);
  });

  test('an item of a list was given up', async ({ system }) => {
    const officer = await signIn(system);
    const almaz = await system.signInAsAdministrator();
    const [occupation] = (await almaz.get('/api/lists')).body.lists.occupations;
    const row = { ...YONAS_ROW, occupation: occupation.name };
    const { id } = await check(officer, peopleFile(row, REGULAR_ROW));
    const retired = await almaz.patch(`/api/lists/occupations/items/${occupation.id}`, {
      retired: true,
    });
    expect(retired.status).toBe(200);

    const answer = await commit(officer, id);

    expect(answer).toMatchObject({ commit: { rows: 1 }, waiting: [{ number: 2, state: 'error' }] });
    expect((await rowOf(officer, id, 2)).problems).toEqual([
      { column: 'occupation', code: 'import.not_in_list' },
    ]);
  });

  test('a row that was sent back can be tried again, unlike one with errors in the file', async ({
    system,
  }) => {
    const officer = await signIn(system);
    const almaz = await system.signInAsAdministrator();
    const [occupation] = (await almaz.get('/api/lists')).body.lists.occupations;
    const setRetired = (retired: boolean) =>
      almaz.patch(`/api/lists/occupations/items/${occupation.id}`, { retired });
    const { id } = await check(
      officer,
      peopleFile({ ...YONAS_ROW, occupation: occupation.name }, { ...REGULAR_ROW, phone: '1' }),
    );
    await setRetired(true);
    await commit(officer, id, [2]);

    expect(await rowsOf(officer, id)).toMatchObject([
      { number: 2, state: 'error', isSentBack: true },
      { number: 3, state: 'error', isSentBack: false },
    ]);
    await setRetired(false);
    expect((await decide(officer, id, 2, 'other')).status).toBe(204);
    expect(await rowOf(officer, id, 2)).toMatchObject({ state: 'ready', isSentBack: false });
    expect((await commit(officer, id)).commit).toMatchObject({ rows: 1, registered: 1 });
  });

  test('a child came of age, and is still the Child who joined', async ({ system }) => {
    const uploader = await signIn(system);
    // Eighteen on 21 Tahsas 2019, in ten days.
    const row = {
      ...{ ...HANA_ROW, birthDate: '21/04/2001', phone: '0922000001' },
      ...{ category: 'Child', yearJoined: '01/01/2015' },
    };
    const { id } = await check(uploader, peopleFile(row));
    system.clock.advance({ days: 11 });
    const officer = await signIn(system);

    await commit(officer, id);

    const { state, committed } = await rowOf(officer, id, 2);
    expect(state).toBe('committed');
    const hr = await signInWith(system, { role: 'hr_officer' });
    expect(await periodsOf(hr, committed.personId, 'category')).toEqual([
      ['child', '2022-09-11', null],
    ]);
  });
});

describe('guardians', () => {
  test.for([
    ['before', [SARA_ROW, HANA_ROW, DANIEL_ROW], 0, [1, 2]],
    ['after', [HANA_ROW, DANIEL_ROW, SARA_ROW], 2, [0, 1]],
  ] as const)(
    'with a row %s their children are one person',
    async ([, file, parent, children], { system }) => {
      const officer = await signIn(system);
      const { ids, answer } = await importPeople(officer, ...file);
      expect(answer.commit).toMatchObject({ registered: 3, guardians: 0 });
      for (const child of children) {
        expect(await guardianIdOf(officer, ids[child]!)).toBe(ids[parent]);
      }
    },
  );

  test('without a row are shared by brothers and sisters, now and later', async ({ system }) => {
    const officer = await signIn(system);
    const liya = { ...HANA_ROW, givenName: 'Liya', birthDate: '21/01/2012' };
    const { id } = await check(officer, peopleFile(HANA_ROW, DANIEL_ROW, liya));
    expect((await commit(officer, id, [2, 3])).commit).toMatchObject({ guardians: 1 });
    expect((await commit(officer, id, [4])).commit).toMatchObject({ guardians: 0 });
    const ids = (await rowsOf(officer, id)).map(({ committed }) => committed.personId);
    const guardians = await Promise.all(ids.map((child) => guardianIdOf(officer, child)));
    expect(new Set(guardians).size).toBe(1);
  });

  test('who are on record are not recorded again', async ({ system }) => {
    const officer = await signIn(system);
    const sara = await guardianIdOf(officer, await register(officer, HANA));
    const { ids, answer } = await importPeople(officer, DANIEL_ROW);
    expect(answer.commit).toMatchObject({ registered: 1, guardians: 0 });
    expect(await guardianIdOf(officer, ids[0]!)).toBe(sara);
  });

  test('alike to someone registered since are asked about', async ({ system }) => {
    const officer = await signIn(system);
    const { id } = await check(officer, peopleFile(DANIEL_ROW));
    const sara = await guardianIdOf(officer, await register(officer, HANA));
    expect((await commit(officer, id)).waiting).toEqual([{ number: 2, state: 'duplicate' }]);
    expect((await rowOf(officer, id, 2)).duplicates).toMatchObject([
      { about: 'guardian', person: { id: sara } },
    ]);

    await decide(officer, id, 2, 'same');
    await commit(officer, id);
    const { committed } = await rowOf(officer, id, 2);
    expect(await guardianIdOf(officer, committed.personId)).toBe(sara);
  });

  test('about whom the check asked keep the row waiting until that is answered', async ({
    system,
  }) => {
    const officer = await signIn(system);
    const sara = await guardianIdOf(officer, await register(officer, HANA));
    // Without the phone of the one on record, only the names are the same.
    const row = { ...DANIEL_ROW, guardianPhone: '0933999999' };
    const { id } = await check(officer, peopleFile(row));

    expect(await commit(officer, id, [2])).toEqual({
      ...{ commit: null, before: 0, waiting: [{ number: 2, state: 'duplicate' }] },
    });
    await decide(officer, id, 2, 'other');
    expect((await commit(officer, id)).commit).toMatchObject({ registered: 1, guardians: 1 });
    const { committed } = await rowOf(officer, id, 2);
    expect(await guardianIdOf(officer, committed.personId)).not.toBe(sara);
  });

  test('whose own row is left out are recorded with the child', async ({ system }) => {
    const officer = await signIn(system);
    const { id } = await check(officer, peopleFile(SARA_ROW, HANA_ROW));
    await decide(officer, id, 2, 'leave out');
    expect((await commit(officer, id)).commit).toMatchObject({ registered: 1, guardians: 1 });
  });

  test('cannot be the ward of their own ward on record', async ({ system }) => {
    const officer = await signIn(system);
    const hana = await register(officer, bornOn(HANA, '2000-01-01'));
    const sara = await guardianIdOf(officer, hana);
    const row = {
      ...{ ...SARA_ROW, guardianGivenName: 'Hana', guardianFatherName: 'Dawit' },
      ...{ guardianGrandfatherName: 'Alemu', guardianPhone: '0922000001' },
    };
    const { id } = await check(officer, peopleFile(row));
    await decide(officer, id, 2, 'same');

    const { waiting } = await commit(officer, id);

    expect(waiting).toEqual([{ number: 2, state: 'error' }]);
    expect((await rowOf(officer, id, 2)).problems).toEqual([
      { column: 'guardianGivenName', code: 'family.already_tied' },
    ]);
    expect((await profileOf(officer, sara)).memberNumber).toBeNull();
  });
});

test('people who were imported go on like everyone else', async ({ system }) => {
  const officer = await signIn(system);
  const { ids } = await importPeople(
    officer,
    REGULAR_ROW,
    { ...HANA_ROW, category: 'Child', yearJoined: '2015' },
    { ...YONAS_ROW, category: 'Candidate', yearJoined: '01/01/2019', completionVerified: 'Yes' },
  );
  const [meron, hana, yonas] = ids as [string, string, string];
  const head = await signInAsHrHead(system);

  await record(head, meron, leave('2026-12-20', '2027-03-01'));
  expect(await standingOf(officer, meron)).toMatchObject({ status: 'on_leave' });
  await fileForm(officer, yonas, PERMANENT_FORM);
  expect(await standingOf(officer, yonas)).toMatchObject({ category: 'regular', status: 'active' });
  const again = await officer.post(`/api/people/${hana}/forms`, CHILD_FORM);
  expect([again.status, again.body.code]).toEqual([409, 'membership.already_member']);
  expect((await decideAbout(head, hana, leave('2026-12-20'))).status).toBe(204);
});

test('the comparison shows both people, and the view is logged for each', async ({ system }) => {
  const officer = await signIn(system);
  const yonas = await register(officer, YONAS);
  const { id } = await check(officer, peopleFile({ ...YONAS_ROW, phone: '0911999999' }));

  const { status, body } = await officer.get(`/api/import/batches/${id}/rows/2/comparison`);

  const [question] = (await rowOf(officer, id, 2)).duplicates;
  expect([status, body]).toMatchObject([
    200,
    {
      row: { number: 2, state: 'duplicate', duplicates: [{ id: question.id }] },
      person: { givenName: 'Yonas', phones: ['+251911999999'], gender: 'male' },
      guardian: null,
      others: [{ id: question.id, givenName: 'Yonas', phones: ['+251911234567'] }],
    },
  ]);
  const [viewed] = await auditEntries(system, 'import.person_compared');
  expect(viewed).toMatchObject({ person_id: yonas, changes: {}, details: {} });
  const [compared] = await auditEntries(system, 'import.row_compared');
  expect(compared).toMatchObject({ record_id: id });
});
