import { describe, expect } from 'vitest';
import { codesOf } from '../support/cards.ts';
import type { TestClient } from '../support/client.ts';
import { FIRST_SEMESTER, registerMember } from '../support/membership.ts';
import { answered, bornOn, HANA, register, YONAS } from '../support/people.ts';
import { queryAsOwner } from '../support/postgres.ts';
import {
  check,
  commit,
  decide,
  HANA_ROW,
  importPeople,
  peopleFile,
  REGULAR_ROW,
  rowsOf,
  tryToCommit,
  YONAS_ROW,
} from '../support/spreadsheets.ts';
import { test } from '../support/test.ts';
import { signInWith } from '../support/users.ts';

/** Rows enter the register. Today is 11 Tahsas 2019. */

const ABEL_ROW = { ...YONAS_ROW, givenName: 'Abel', fatherName: 'Haile', phone: '0911000009' };
const peopleOnRecord = async (officer: TestClient) =>
  (await officer.post('/api/people/search', { page: 1 })).body.total as number;

test('a Learner, a child with a guardian and a Member enter the register', async ({ system }) => {
  const officer = await signInWith(system, { role: 'records_officer' });

  const { answer, rows, ids } = await importPeople(officer, YONAS_ROW, HANA_ROW, REGULAR_ROW);

  expect(answer).toMatchObject({
    commit: { rows: 3, registered: 3, onRecord: 0, guardians: 1 },
    before: 0,
    waiting: [],
  });
  expect(rows.map(({ state }) => state)).toEqual(['committed', 'committed', 'committed']);
  const [yonas, hana, meron] = await Promise.all(
    ids.map(async (id) => (await officer.get(`/api/people/${id}`)).body),
  );
  expect(yonas).toMatchObject({
    givenName: 'Yonas',
    isLearner: true,
    memberNumber: null,
    personal: { gender: 'male', birthDate: { date: '2007-09-12', precision: 'day' } },
    contact: { phones: ['+251911234567'] },
  });
  expect(hana).toMatchObject({ givenName: 'Hana', isLearner: true });
  const { relatives } = (await officer.get(`/api/people/${ids[1]}/family`)).body;
  expect(relatives).toMatchObject([
    { givenName: 'Sara', isPrimaryGuardian: true, isResponsible: true, phones: ['+251933000001'] },
  ]);
  expect(meron).toMatchObject({ category: 'regular', status: 'active', isLearner: false });
  // Meron belongs to the Youth and joined in 2010.
  expect(meron.memberNumber).toBe('Y100001');
  expect(new Set(await codesOf(officer, ...ids)).size).toBe(3);
});

test('only the chosen rows enter, while others wait', async ({ system }) => {
  const officer = await signInWith(system, { role: 'records_officer' });
  await register(officer, YONAS);
  const wrong = { ...ABEL_ROW, givenName: 'Samuel', phone: '0911' };
  const file = peopleFile(ABEL_ROW, wrong, YONAS_ROW, HANA_ROW, REGULAR_ROW);
  const { id, readyRows } = await check(officer, file);
  expect(readyRows).toEqual([2, 5, 6]);

  // The one with an error and the possible duplicate were chosen too, as a page left open may do.
  const { status, body } = await tryToCommit(officer, id, [2, 3, 4, 6]);

  expect([status, body]).toMatchObject([
    201,
    {
      commit: { rows: 2, registered: 2 },
      waiting: [
        { number: 3, state: 'error' },
        { number: 4, state: 'duplicate' },
      ],
    },
  ]);
  const states = (await rowsOf(officer, id)).map(({ state }) => state);
  expect(states).toEqual(['committed', 'error', 'duplicate', 'ready', 'committed']);
  const batch = (await officer.get(`/api/import/batches/${id}`)).body;
  expect(batch).toMatchObject({
    readyRows: [5],
    counts: { rows: 5, error: 1, duplicate: 1, ready: 1, leftOut: 0, committed: 2 },
  });

  expect((await commit(officer, id)).commit).toMatchObject({ rows: 1, guardians: 1 });
});

test('the history says who uploaded and who committed, and how many', async ({ system }) => {
  const uploader = await signInWith(system, { role: 'hr_officer' });
  const officer = await signInWith(system, { role: 'records_officer' });
  const nameOf = async (browser: TestClient) =>
    (await browser.get('/api/session')).body.user.username as string;
  await register(officer, YONAS);
  const { id } = await check(uploader, peopleFile(YONAS_ROW, HANA_ROW, ABEL_ROW));
  await commit(officer, id, [3]);
  system.clock.advance({ hours: 1 });
  await decide(officer, id, 2, 'same');
  await commit(officer, id);

  const [batch] = (await uploader.get('/api/import/batches')).body.items;

  expect(batch).toMatchObject({
    uploadedBy: await nameOf(uploader),
    counts: { rows: 3, committed: 3 },
    commits: [
      {
        ...{ committedAt: '2026-12-20T10:00:00.000Z', committedBy: await nameOf(officer) },
        ...{ rows: 2, registered: 1, onRecord: 1, guardians: 0 },
      },
      {
        ...{ committedAt: '2026-12-20T09:00:00.000Z', committedBy: await nameOf(officer) },
        ...{ rows: 1, registered: 1, onRecord: 0, guardians: 1 },
      },
    ],
  });
});

test('a person leads back to the file and row', async ({ system }) => {
  const officer = await signInWith(system, { role: 'records_officer' });
  const { username } = (await officer.get('/api/session')).body.user;
  const { batchId, ids } = await importPeople(officer, YONAS_ROW, HANA_ROW);
  const [{ personId: guardian }] = (await officer.get(`/api/people/${ids[1]}/family`)).body
    .relatives;
  const other = await register(officer, { ...YONAS, givenName: 'Samuel' });

  for (const role of ['records_officer', 'hr_officer', 'auditor'] as const) {
    const browser = await signInWith(system, { role });
    const originOf = async (personId: string) =>
      (await browser.get(`/api/import/origins/${personId}`)).body.items;

    const origin = {
      ...{ batchId, fileName: 'people.xlsx', outcome: 'registered' },
      ...{ committedAt: '2026-12-20T09:00:00.000Z', committedBy: username },
    };
    expect(await originOf(ids[0]!)).toEqual([{ ...origin, row: 2, as: 'person' }]);
    expect(await originOf(ids[1]!)).toEqual([{ ...origin, row: 3, as: 'person' }]);
    expect(await originOf(guardian)).toEqual([{ ...origin, row: 3, as: 'guardian' }]);
    expect(await originOf(other)).toEqual([]);
  }
});

describe('Member Numbers', () => {
  test('go on after those that were issued, by the year of joining', async ({ system }) => {
    const officer = await signInWith(system, { role: 'records_officer' });
    const before = await registerMember(officer, bornOn(YONAS, '1985-01-01'), FIRST_SEMESTER);
    expect(before.memberNumber).toBe('A190001');
    const member = (givenName: string, yearJoined: string, phone: string) => ({
      ...{ ...REGULAR_ROW, birthDate: '10/02/1970', givenName, yearJoined, phone },
    });

    const { ids } = await importPeople(
      officer,
      member('Meron', '2019', '0944000001'),
      member('Rahel', '2010', '0944000002'),
      member('Liya', '2019', '0944000003'),
      member('Selam', '2010', '0944000004'),
    );

    const numbers = [];
    for (const id of [before.id, ...ids]) {
      numbers.push((await officer.get(`/api/people/${id}`)).body.memberNumber);
    }
    expect(numbers).toEqual(['A190001', 'A190002', 'A100001', 'A190003', 'A100002']);
    const after = await registerMember(
      officer,
      { ...bornOn(YONAS, '1985-01-01'), givenName: 'Kidus' },
      FIRST_SEMESTER,
    );
    expect(after.memberNumber).toBe('A190004');
  });

  test('that are used up stop the whole commit, and nothing of it is there', async ({ system }) => {
    const officer = await signInWith(system, { role: 'records_officer' });
    await importPeople(officer, { ...REGULAR_ROW, givenName: 'Liya', phone: '0944000009' });
    // As after ten thousand people, which would take too long here.
    await queryAsOwner(system.database, 'UPDATE membership.number_sequence SET last_issued = 9999');
    const before = await peopleOnRecord(officer);
    const { id } = await check(officer, peopleFile(YONAS_ROW, HANA_ROW, REGULAR_ROW));

    const { status, body } = await tryToCommit(officer, id, [2, 3, 4]);

    expect([status, body.code]).toEqual([409, 'membership.numbers_used_up']);
    expect(await peopleOnRecord(officer)).toBe(before);
    expect((await officer.get(`/api/import/batches/${id}`)).body).toMatchObject({
      ...{ readyRows: [2, 3, 4], commits: [] },
    });
    // The Learners alone need no number.
    expect((await commit(officer, id, [2, 3])).commit).toMatchObject({ registered: 2 });
  });
});

describe('committing twice', () => {
  test('adds nobody twice, as after an answer that was lost', async ({ system }) => {
    const officer = await signInWith(system, { role: 'records_officer' });
    const { id } = await check(officer, peopleFile(YONAS_ROW, HANA_ROW, REGULAR_ROW));
    await commit(officer, id, [2, 3]);
    const before = await peopleOnRecord(officer);

    const again = await commit(officer, id, [2, 3]);
    expect(again).toEqual({ commit: null, before: 2, waiting: [] });
    expect(await peopleOnRecord(officer)).toBe(before);

    const more = await commit(officer, id, [2, 3, 4]);
    expect(more).toMatchObject({ commit: { rows: 1 }, before: 2, waiting: [] });
    expect(await peopleOnRecord(officer)).toBe(before + 1);
  });

  test('of the same people in another file asks about each of them', async ({ system }) => {
    const officer = await signInWith(system, { role: 'records_officer' });
    await importPeople(officer, YONAS_ROW, REGULAR_ROW);
    const { counts } = await check(officer, peopleFile(YONAS_ROW, REGULAR_ROW));
    expect(counts).toMatchObject({ ready: 0, duplicate: 2 });
  });
});

test('rows are refused that make no sense', async ({ system }) => {
  const officer = await signInWith(system, { role: 'records_officer' });
  const { id } = await check(officer, peopleFile(YONAS_ROW));
  for (const rows of [[], [0], ['2'], undefined, Array(5_001).fill(2)]) {
    const { status } = await officer.post(`/api/import/batches/${id}/commits`, { rows });
    expect(status).toBe(400);
  }
  // Nobody is there under this number, so there is nothing to say about it.
  expect(await commit(officer, id, [99])).toEqual({ commit: null, before: 0, waiting: [] });
  const { status } = await tryToCommit(officer, crypto.randomUUID(), [2]);
  expect(status).toBe(404);
});

test('a guardian who is registered later keeps their record', async ({ system }) => {
  const officer = await signInWith(system, { role: 'records_officer' });
  const sara = {
    ...{ ...REGULAR_ROW, phone: '0933000001' },
    ...{ givenName: 'Sara', fatherName: 'Girma', grandfatherName: 'Wolde' },
  };
  const { id } = await check(officer, peopleFile(HANA_ROW, sara));
  await commit(officer, id, [2]);
  const hana = (await rowsOf(officer, id))[0].committed.personId;
  const guardianOf = async (personId: string) =>
    (await officer.get(`/api/people/${personId}/family`)).body.relatives[0].personId;
  const guardian = await guardianOf(hana);

  const { commit: saved } = await commit(officer, id, [3]);

  expect(saved).toMatchObject({ registered: 1, guardians: 0 });
  expect((await rowsOf(officer, id))[1].committed.personId).toBe(guardian);
  expect((await officer.get(`/api/people/${guardian}`)).body).toMatchObject({
    ...{ givenName: 'Sara', memberNumber: 'Y100001' },
    personal: { gender: 'female' },
  });
  // Someone who registers a child of hers now finds her, and nobody else.
  const draft = (await answered(officer, HANA)) as {
    family: { guardian: { relative: { notDuplicateOf: string[] } } };
  };
  expect(draft.family.guardian.relative.notDuplicateOf).toEqual([guardian]);
});
