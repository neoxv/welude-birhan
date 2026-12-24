import { afterEach, beforeEach, expect, test } from 'vitest';
import { checkIn, close, createProgram, openSession } from '../support/attendance.ts';
import { whileChangesWait } from '../support/audit.ts';
import { cardOf, print } from '../support/cards.ts';
import { TestClient } from '../support/client.ts';
import { decide, leave, signInAsHrHead } from '../support/decisions.ts';
import { openDetails } from '../support/editing.ts';
import { registerWithGuardian, tie } from '../support/family.ts';
import { file, PERMANENT_FORM, registerMember } from '../support/membership.ts';
import { comparisonOf, merge } from '../support/merging.ts';
import { HANA, register, SARA, YONAS } from '../support/people.ts';
import {
  check,
  decide as decideRow,
  peopleFile,
  rowsOf,
  tryToCommit,
  YONAS_ROW,
} from '../support/spreadsheets.ts';
import { startTestSystem, type TestSystem } from '../support/system.ts';
import { createUser, signInWith, YOUTH } from '../support/users.ts';

/**
 * A merge and something else about the same people at the same moment. Neither fails for that reason,
 * and nothing is recorded for the record that is gone.
 */

let system: TestSystem;
let officer: TestClient;
let kept: string;
let merged: string;
beforeEach(async () => {
  system = await startTestSystem();
  officer = await signInWith(system, { role: 'records_officer' });
  kept = await register(officer, YONAS);
  merged = await register(officer, YONAS);
});
afterEach(() => system.stop());

type Work = () => Promise<{ status: number; body: { code?: string } | null }>;

const answerOf = ({ status, body }: Awaited<ReturnType<Work>>) =>
  body?.code ? [status, body.code] : [status];

/** Lets the first come so far that the second has to wait for it. Gives the answers of both. */
async function together(first: Work, second: Work) {
  const answers = await whileChangesWait(system, 2, (waiting) => [
    first(),
    waiting(1).then(second),
  ]);
  return answers.map(answerOf);
}

/**
 * The same for two who record or join people. Only one of them at a time gets as far as the database,
 * and it does not matter which. Gives the answers in order.
 */
async function inTurn(...both: [Work, Work]) {
  const answers = await whileChangesWait(system, 1, () => both.map((work) => work()));
  return answers.map(answerOf).sort();
}
const joining = async (pair = { kept, merged }): Promise<Work> => {
  const { state } = await comparisonOf(officer, pair.kept, pair.merged);
  return () => merge(officer, pair, { state });
};

test('an edit that waits for the merge is refused, and one before it refuses the merge', async () => {
  const save = await openDetails(officer, merged);
  const edit = () => save({ placeOfBirth: 'Adama' });
  expect(await together(await joining(), edit)).toEqual([[200], [409, 'people.merged']]);

  const [a, b] = [await register(officer, YONAS), await register(officer, YONAS)];
  const saveOther = await openDetails(officer, b);
  const join = await joining({ kept: a, merged: b });
  expect(await together(() => saveOther({ placeOfBirth: 'Adama' }), join)).toEqual([
    [204],
    [409, 'merging.changed_meanwhile'],
  ]);
});

test('a Form that waits for the merge is refused', async () => {
  const filing = () => file(officer, merged, PERMANENT_FORM);
  expect(await together(await joining(), filing)).toEqual([[200], [409, 'people.merged']]);
  expect((await officer.get(`/api/people/${kept}`)).body.memberNumber).toBeNull();
});

test('a decision that waits for the merge is refused', async () => {
  const head = await signInAsHrHead(system);
  const { id } = await registerMember(officer, YONAS, PERMANENT_FORM);
  const deciding = () => decide(head, id, leave('2026-12-20'));
  const join = await joining({ kept, merged: id });
  expect(await together(join, deciding)).toEqual([[200], [409, 'people.merged']]);
});

test.each(['merge', 'check-in'])('a check-in and a merge, the %s first', async (first) => {
  const hr = await signInWith(system, { role: 'hr_officer' });
  const session = await openSession(hr, await createProgram(system, 'Bible study', [YOUTH]), {
    time: '12:00',
  });
  const coming: Work = async () => ({ status: 200, body: await checkIn(hr, session, merged) });
  const join = await joining();
  await (first === 'merge' ? together(join, coming) : together(coming, join));
  const { items } = (await hr.get(`/api/attendance/sessions/${session}/people`)).body;
  expect(items).toHaveLength(1);
  expect(items[0]).toMatchObject({ person: { id: kept }, record: { status: 'present' } });
});

test.each(['merge', 'closing'])('a closing and a merge, the %s first', async (first) => {
  const hr = await signInWith(system, { role: 'hr_officer' });
  const session = await openSession(hr, await createProgram(system, 'Bible study', [YOUTH]), {
    time: '12:00',
  });
  const closing: Work = () => close(hr, session);
  const join = await joining();
  const answers = await (first === 'merge' ? together(join, closing) : together(closing, join));
  expect(answers).toEqual([[200], [200]]);
  const { items } = (await hr.get(`/api/attendance/sessions/${session}/people`)).body;
  expect(items).toHaveLength(1);
  expect(items[0]).toMatchObject({ person: { id: kept }, record: { status: 'absent' } });
});

test('two merges that share a person come one after the other', async () => {
  const third = await register(officer, YONAS);
  const [one, two] = [await joining(), await joining({ kept: third, merged })];
  expect(await inTurn(one, two)).toEqual([[200], [409, 'people.merged']]);
  expect([kept, third]).toContain((await officer.get(`/api/people/${merged}`)).body.id);
});

test('a registration and a merge do not wait for each other for ever', async () => {
  const join = await joining();
  const registering = () => officer.post('/api/people', { ...HANA, givenName: 'Liya' });
  expect(await inTurn(join, registering)).toEqual([[200], [201]]);
});

test('a commit of an import and a merge come one after the other, on two servers as well', async () => {
  const copy = await system.startCopy();
  const elsewhere = new TestClient(copy.url);
  const { credentials } = await createUser(await system.signInAsAdministrator(), 'rahel', [
    { role: 'records_officer' },
  ]);
  expect((await elsewhere.post('/api/session', credentials)).status).toBe(201);

  for (const [index, browser] of [officer, elsewhere].entries()) {
    const names = { fatherName: ['Hailu', 'Mulugeta'][index]! };
    // The row resembles only the record that will be gone.
    const pair = {
      kept: await register(officer, { ...YONAS, ...names, givenName: 'Samuel' }),
      merged: await register(officer, { ...YONAS, ...names }),
    };
    const { id } = await check(officer, peopleFile({ ...YONAS_ROW, ...names }));
    await decideRow(officer, id, 2, 'same');

    const committing = () => tryToCommit(browser, id, [2]);
    expect(await inTurn(await joining(pair), committing)).toEqual([[200], [201]]);

    const [row] = await rowsOf(officer, id);
    expect(row.committed).toEqual({ personId: pair.kept, outcome: 'on_record' });
  }
  await copy.stop();
});

test('a relative, a card and a link are never of the record that is gone', async () => {
  const { child } = await registerWithGuardian(officer, HANA, SARA);
  expect(await together(await joining(), () => tie(officer, child, 'Sibling', merged))).toEqual([
    [200],
    [409, 'people.merged'],
  ]);

  const [a, b] = [await register(officer, YONAS), await register(officer, YONAS)];
  const printing = await together(await joining({ kept: a, merged: b }), () => print(officer, [b]));
  expect(printing).toEqual([[200], [409, 'people.merged']]);
  expect((await cardOf(officer, a)).otherCards).toBe(1);

  const [c, d] = [await register(officer, YONAS), await register(officer, YONAS)];
  const administrator = await system.signInAsAdministrator();
  const { id } = await createUser(administrator, 'yonas');
  const linking = () => administrator.put(`/api/users/${id}/person`, { personId: d });
  const [, linked] = await together(await joining({ kept: c, merged: d }), linking);
  expect(linked![0]).toBe(409);
});
