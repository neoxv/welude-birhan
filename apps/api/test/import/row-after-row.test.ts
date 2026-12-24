import { describe, expect } from 'vitest';
import { auditEntries } from '../support/audit.ts';
import type { TestClient } from '../support/client.ts';
import { familyOf, registerWithGuardian } from '../support/family.ts';
import { fileForm, FIRST_SEMESTER, standingOf } from '../support/membership.ts';
import { bornOn, HANA, register, YONAS } from '../support/people.ts';
import {
  check,
  commit,
  decide,
  HANA_ROW,
  peopleFile,
  REGULAR_ROW,
  rowsOf,
  type TypedPerson,
} from '../support/spreadsheets.ts';
import type { TestSystem } from '../support/system.ts';
import { test } from '../support/test.ts';
import { signInWith } from '../support/users.ts';

/** Rows of somebody who is in the register already, by an earlier row of the file or before it. */

const signIn = (system: TestSystem) => signInWith(system, { role: 'records_officer' });
const DIED = { status: 'Terminated', statusSince: '2018', terminationReason: 'Death' };
const CONSENT = { consentMethod: 'On paper', consentDate: '01/03/2019' };
const NAMES_KIDUS: TypedPerson = {
  ...{ guardianGivenName: 'Kidus', guardianFatherName: 'Alemu', guardianGrandfatherName: 'Tola' },
  guardianPhone: '0955000001',
};
/** Meron of `REGULAR_ROW`, as a Learner on record. */
const MERON = {
  ...bornOn(YONAS, '1996-10-20'),
  ...{ givenName: 'Meron', fatherName: 'Kebede', grandfatherName: 'Assefa' },
  contact: { phones: ['0944 00 00 01'] },
};
/** What a commit adds to the row. The check may have found something as well. */
const added = ({ notices }: { notices: string[] }) =>
  notices.filter((notice) => /not_taken|replaced/.test(notice));

const samePerson = (officer: TestClient, id: string, number: number) =>
  decide(officer, id, number, ({ about }) => (about === 'person' ? 'same' : 'other'));

/** Commits the ready row first, as the page offers it, and then each of the others. */
async function commitInTurn(officer: TestClient, ...rows: TypedPerson[]) {
  const { id, readyRows } = await check(officer, peopleFile(...rows));
  expect(readyRows).toEqual([2]);
  await commit(officer, id);
  for (const number of rows.slice(1).map((_, index) => index + 3)) {
    await samePerson(officer, id, number);
    await commit(officer, id, [number]);
  }
  return { id: id as string, rows: await rowsOf(officer, id) };
}

describe('after another row of the same person entered', () => {
  test('a row that contradicts the Membership goes back, however often', async ({ system }) => {
    const officer = await signIn(system);
    const { id, rows } = await commitInTurn(officer, REGULAR_ROW, { ...REGULAR_ROW, ...DIED });

    const problems = ['status', 'statusSince', 'terminationReason'].map((column) => ({
      ...{ column, code: 'import.rows_disagree' },
    }));
    expect(rows).toMatchObject([
      { state: 'committed' },
      { state: 'error', isSentBack: true, problems },
    ]);
    const { personId } = rows[0].committed;
    expect(await standingOf(officer, personId)).toMatchObject({ status: 'active' });

    await samePerson(officer, id, 3);
    expect(await commit(officer, id, [3])).toMatchObject({
      ...{ commit: null, waiting: [{ number: 3, state: 'error' }] },
    });
    expect((await decide(officer, id, 3, 'leave out')).status).toBe(204);
  });

  test('of two more rows only the one that contradicts it goes back', async ({ system }) => {
    const officer = await signIn(system);
    const dead = { ...REGULAR_ROW, ...DIED };
    const { id } = await check(officer, peopleFile(REGULAR_ROW, dead, REGULAR_ROW));
    await commit(officer, id, [2]);
    for (const number of [3, 4]) await samePerson(officer, id, number);

    expect(await commit(officer, id, [3, 4])).toMatchObject({
      ...{ commit: { rows: 1 }, waiting: [{ number: 3, state: 'error' }] },
    });
  });

  test('a row that says the same enters without a word', async ({ system }) => {
    const officer = await signIn(system);
    const row = { ...REGULAR_ROW, yearJoined: '05/03/2010' };
    const { rows } = await commitInTurn(officer, row, REGULAR_ROW);
    expect(rows[1]).toMatchObject({ state: 'committed', committed: { outcome: 'on_record' } });
    expect(added(rows[1])).toEqual([]);
  });

  test('the page says that a consent or a guardian was not taken over', async ({ system }) => {
    const officer = await signIn(system);
    const { rows } = await commitInTurn(
      officer,
      HANA_ROW,
      { ...HANA_ROW, ...CONSENT },
      { ...HANA_ROW, ...NAMES_KIDUS, ...CONSENT },
    );
    expect(rows.map(added)).toEqual([
      [],
      ['consent_not_taken'],
      ['guardian_not_taken', 'consent_not_taken'],
    ]);
  });

  test('the same guardian and consent need no word', async ({ system }) => {
    const officer = await signIn(system);
    const row = { ...HANA_ROW, ...CONSENT };
    const { rows } = await commitInTurn(officer, row, row);
    expect(rows.map(added)).toEqual([[], []]);
  });
});

test.for(['together', 'in turn'])(
  'the page says if a row knows more about the Membership (%s)',
  async (how, { system }) => {
    const officer = await signIn(system);
    const more = { ...REGULAR_ROW, oldPaperId: 'P-12/3' };
    if (how === 'in turn') {
      const { rows } = await commitInTurn(officer, REGULAR_ROW, more);
      expect(rows.map(added)).toEqual([[], ['membership_not_taken']]);
      return;
    }
    const { id } = await check(officer, peopleFile(REGULAR_ROW, more));
    await samePerson(officer, id, 3);
    await commit(officer, id, [2, 3]);
    expect((await rowsOf(officer, id)).map(added)).toEqual([[], ['membership_not_taken']]);
  },
);

describe('somebody on record before the file', () => {
  test('who is a Member: the Membership of the row was not taken over', async ({ system }) => {
    const officer = await signIn(system);
    await fileForm(officer, await register(officer, MERON), FIRST_SEMESTER);
    const { id } = await check(officer, peopleFile({ ...REGULAR_ROW, ...DIED }));
    await decide(officer, id, 2, 'same');

    expect((await commit(officer, id)).commit).toMatchObject({ onRecord: 1 });
    expect((await rowsOf(officer, id)).map(added)).toEqual([['membership_not_taken']]);
  });

  test('who has a guardian: another one and the consent were not taken over', async ({
    system,
  }) => {
    const officer = await signIn(system);
    const { child } = await registerWithGuardian(officer, HANA);
    const { id } = await check(
      officer,
      peopleFile({ ...HANA_ROW, ...NAMES_KIDUS, ...CONSENT }, HANA_ROW),
    );
    for (const number of [2, 3]) {
      await decide(officer, id, number, ({ person, about }) =>
        about === 'guardian' || person?.id === child || !person ? 'same' : 'other',
      );
    }
    await commit(officer, id);
    expect((await rowsOf(officer, id)).map(added)).toEqual([
      ['guardian_not_taken', 'consent_not_taken'],
      [],
    ]);
    expect((await familyOf(officer, child)).relatives).toHaveLength(1);
  });
});

test('the comparison names the present guardian, and the view of them is logged', async ({
  system,
}) => {
  const officer = await signIn(system);
  const { child } = await registerWithGuardian(officer, HANA);
  const { id } = await check(officer, peopleFile({ ...HANA_ROW, ...NAMES_KIDUS }));
  const before = (await auditEntries(system, 'family.guardian_viewed')).length;

  const { body } = await officer.get(`/api/import/batches/${id}/rows/2/comparison`);

  expect(body).toMatchObject({
    person: { guardian: { givenName: 'Kidus', fatherName: 'Alemu', grandfatherName: 'Tola' } },
    guardian: { guardian: null },
    others: [{ guardian: { givenName: 'Sara' } }],
  });
  const viewed = (await auditEntries(system, 'family.guardian_viewed')).slice(before);
  expect(viewed.map(({ person_id }) => person_id)).toEqual([child]);
});
