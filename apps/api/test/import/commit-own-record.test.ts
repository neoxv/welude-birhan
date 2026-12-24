import { expect } from 'vitest';
import type { TestClient } from '../support/client.ts';
import { linkAccount } from '../support/decisions.ts';
import { registerWithGuardian } from '../support/family.ts';
import { fileForm, FIRST_SEMESTER, standingOf } from '../support/membership.ts';
import { bornOn, HANA, register, YONAS } from '../support/people.ts';
import {
  check,
  commit,
  decide,
  peopleFile,
  REGULAR_ROW,
  rowsOf,
  YONAS_ROW,
} from '../support/spreadsheets.ts';
import type { TestSystem } from '../support/system.ts';
import { test } from '../support/test.ts';
import { createUser, signInWith } from '../support/users.ts';

/** Nobody records anything about themselves with an import: another officer has to commit the row. */

const MERON = {
  ...bornOn(YONAS, '1996-10-20'),
  ...{ givenName: 'Meron', fatherName: 'Kebede', grandfatherName: 'Assefa' },
  contact: { phones: ['0944 00 00 01'] },
};
const SARA_ROW = {
  ...{ ...REGULAR_ROW, phone: '0933000001', birthDate: '10/02/1975' },
  ...{ givenName: 'Sara', fatherName: 'Girma', grandfatherName: 'Wolde' },
};

const known = {
  'a guardian': {
    row: SARA_ROW,
    begin: async (helper: TestClient) => (await registerWithGuardian(helper, HANA)).guardian,
  },
  'a Learner': { row: REGULAR_ROW, begin: (helper: TestClient) => register(helper, MERON) },
  'a Member': {
    row: REGULAR_ROW,
    begin: async (helper: TestClient) => {
      const id = await register(helper, MERON);
      await fileForm(helper, id, FIRST_SEMESTER);
      return id;
    },
  },
};

async function officerWho(system: TestSystem, personId: string, isStill: boolean) {
  const administrator = await system.signInAsAdministrator();
  const { id, credentials } = await createUser(administrator, 'own-officer', [
    { role: 'records_officer' },
  ]);
  await linkAccount(system, id, personId);
  if (!isStill) await linkAccount(system, id, null);
  return system.signIn(credentials);
}

test.for(
  Object.entries(known).flatMap(([as, each]) =>
    [true, false].map((isStill) => ({ as, isStill, ...each })),
  ),
)(
  'the row of the officer, known as $as, goes back (still linked: $isStill)',
  async ({ row, begin, isStill }, { system }) => {
    const helper = await signInWith(system, { role: 'records_officer' });
    const me = await begin(helper);
    const before = await standingOf(helper, me);
    const officer = await officerWho(system, me, isStill);
    const { id } = await check(officer, peopleFile(row, YONAS_ROW));
    await decide(officer, id, 2, 'same');

    expect(await commit(officer, id, [2, 3])).toMatchObject({
      ...{ commit: { rows: 1 }, waiting: [{ number: 2, state: 'error' }] },
    });
    const [mine] = await rowsOf(officer, id);
    expect(mine).toMatchObject({
      ...{ isSentBack: true, problems: [{ column: null, code: 'import.own_record' }] },
    });
    expect(await standingOf(helper, me)).toEqual(before);

    // Somebody else may do it.
    await decide(helper, id, 2, 'same');
    expect((await commit(helper, id, [2])).commit).toMatchObject({ rows: 1 });
  },
);
