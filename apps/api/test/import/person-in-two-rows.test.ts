import { describe, expect } from 'vitest';
import { auditEntries } from '../support/audit.ts';
import type { TestClient } from '../support/client.ts';
import { familyOf } from '../support/family.ts';
import { standingOf } from '../support/membership.ts';
import { bornOn, register, YONAS } from '../support/people.ts';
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

/** Two rows that an officer found to be the same person. */

const signIn = (system: TestSystem) => signInWith(system, { role: 'records_officer' });
const { givenName, fatherName, grandfatherName, gender, birthDate, phone } = REGULAR_ROW;
/** Meron of `REGULAR_ROW`, in a row that says nothing about a Membership. */
const LEARNER_ROW = { givenName, fatherName, grandfatherName, gender, birthDate, phone };
const MERON = {
  ...bornOn(YONAS, '1996-10-20'),
  ...{ givenName: 'Meron', fatherName: 'Kebede', grandfatherName: 'Assefa' },
  contact: { phones: ['0944 00 00 01'] },
};
const CONSENT = { consentMethod: 'On paper', consentDate: '01/03/2019' };
const NAMES_KIDUS: TypedPerson = {
  ...{ guardianGivenName: 'Kidus', guardianFatherName: 'Alemu', guardianGrandfatherName: 'Tola' },
  guardianPhone: '0955000001',
};

/** Checks these rows of one person. The guardians are different people if their names are. */
async function checkSame(officer: TestClient, ...rows: TypedPerson[]): Promise<string> {
  const { id } = await check(officer, peopleFile(...rows));
  for (const row of await rowsOf(officer, id)) {
    if (row.state === 'duplicate') {
      await decide(officer, id, row.number, ({ about }) => (about === 'person' ? 'same' : 'other'));
    }
  }
  return id;
}

describe('that contradict each other about the Membership', () => {
  const contradictions: [string, TypedPerson, string[]][] = [
    [
      'dead and Active',
      { status: 'Terminated', statusSince: '2018', terminationReason: 'Death' },
      ['status', 'statusSince', 'terminationReason'],
    ],
    ['joined in different years', { yearJoined: '2012' }, ['yearJoined']],
    ['Regular from different days', { regularSince: '2015' }, ['regularSince']],
    ['of different Categories', { category: 'Special Regular', yearJoined: '1998' }, []],
  ];
  test.for(contradictions)('(%s) both go back', async ([, other, columns], { system }) => {
    const officer = await signIn(system);
    // Old enough for each Category.
    const row = { ...REGULAR_ROW, birthDate: '10/02/1960', yearJoined: '2010' };
    const id = await checkSame(officer, row, { ...row, ...other });

    const { commit: saved, waiting } = await commit(officer, id, [2, 3]);

    expect([saved, waiting]).toEqual([null, [2, 3].map((number) => ({ number, state: 'error' }))]);
    const expected = columns.length > 0 ? columns : ['category', 'yearJoined'];
    for (const { problems, isSentBack } of await rowsOf(officer, id)) {
      expect(isSentBack).toBe(true);
      expect(problems).toEqual(
        expected.map((column) => ({ column, code: 'import.rows_disagree' })),
      );
    }

    // The wrong one is left out, and the other one tried again.
    await decide(officer, id, 3, 'leave out');
    await decide(officer, id, 2, 'same');
    expect((await commit(officer, id, [2])).commit).toMatchObject({ registered: 1 });
  });

  test('go back for a Learner on record too', async ({ system }) => {
    const officer = await signIn(system);
    const meron = await register(officer, MERON);
    const id = await checkSame(officer, REGULAR_ROW, { ...REGULAR_ROW, yearJoined: '2012' });
    expect((await commit(officer, id, [2, 3])).commit).toBeNull();
    expect((await standingOf(officer, meron)).memberNumber).toBeNull();
  });
});

test('that agree are added once, also if one knows the day and the other the year', async ({
  system,
}) => {
  const officer = await signIn(system);
  const id = await checkSame(officer, REGULAR_ROW, { ...REGULAR_ROW, yearJoined: '05/02/2010' });
  expect((await commit(officer, id, [2, 3])).commit).toMatchObject({ registered: 1, onRecord: 1 });
});

describe('of whom only one names', () => {
  test('a guardian: they are taken over with the consent', async ({ system }) => {
    const officer = await signIn(system);
    const id = await checkSame(officer, REGULAR_ROW, {
      ...{ ...LEARNER_ROW, ...NAMES_KIDUS, ...CONSENT },
    });

    expect((await commit(officer, id, [2, 3])).commit).toMatchObject({ guardians: 1 });

    const [first, second] = await rowsOf(officer, id);
    const family = await familyOf(officer, first.committed.personId);
    expect(family).toMatchObject({
      relatives: [{ givenName: 'Kidus', isPrimaryGuardian: true }],
      consents: [{ method: 'written', givenOn: '2026-11-10' }],
    });
    expect(second.notices).not.toContain('guardian_not_taken');
    // The guardian leads to the row that names them.
    const { items } = (await officer.get(`/api/import/origins/${family.relatives[0].personId}`))
      .body;
    expect(items).toMatchObject([{ row: 3, as: 'guardian' }]);
  });

  test('the consent of the same guardian: it is taken over', async ({ system }) => {
    const officer = await signIn(system);
    const { id } = await check(officer, peopleFile(HANA_ROW, { ...HANA_ROW, ...CONSENT }));
    await decide(officer, id, 3, 'same');
    await commit(officer, id, [2, 3]);
    const [first] = await rowsOf(officer, id);
    expect((await familyOf(officer, first.committed.personId)).consents).toHaveLength(1);
  });
});

test('that name different guardians: the page says whose was not taken over', async ({
  system,
}) => {
  const officer = await signIn(system);
  const id = await checkSame(officer, HANA_ROW, { ...HANA_ROW, ...NAMES_KIDUS, ...CONSENT });

  expect((await commit(officer, id, [2, 3])).commit).toMatchObject({ rows: 2, guardians: 1 });

  const [first, second] = await rowsOf(officer, id);
  expect(first.notices).not.toContain('guardian_not_taken');
  expect(second.notices).toEqual(
    expect.arrayContaining(['guardian_not_taken', 'consent_not_taken']),
  );
  expect(await familyOf(officer, first.committed.personId)).toMatchObject({
    ...{ relatives: [{ givenName: 'Sara' }], consents: [] },
  });
});

test('the log names the row that the Membership came from', async ({ system }) => {
  const officer = await signIn(system);
  await register(officer, MERON);
  const id = await checkSame(officer, REGULAR_ROW, LEARNER_ROW);
  await commit(officer, id, [2, 3]);
  const [entry] = await auditEntries(system, 'import.membership_added');
  expect(entry!.details).toEqual({ import: id, row: 2 });
});
