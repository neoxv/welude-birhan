import { describe, expect } from 'vitest';
import { auditEntries } from '../support/audit.ts';
import type { TestClient } from '../support/client.ts';
import { record, signInAsHrHead, termination } from '../support/decisions.ts';
import { familyOf, registerWithGuardian, relationship, tie } from '../support/family.ts';
import { fileForm, FIRST_SEMESTER } from '../support/membership.ts';
import { bornOn, HANA, register, SARA, YONAS } from '../support/people.ts';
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
  type TypedPerson,
  YONAS_ROW,
} from '../support/spreadsheets.ts';
import type { TestSystem } from '../support/system.ts';
import { test } from '../support/test.ts';
import { signInWith } from '../support/users.ts';

/** The guardians of people who enter the register, and what is on record about them already. */

const signIn = (system: TestSystem) => signInWith(system, { role: 'records_officer' });
const problemsOf = async (officer: TestClient, batchId: string, number: number) =>
  (await rowsOf(officer, batchId)).find((row) => row.number === number).problems;

/** The guardian of `HANA_ROW`, with a row of her own. */
const SARA_ROW: TypedPerson = {
  ...{ ...REGULAR_ROW, phone: '0933000001', birthDate: '10/02/1975' },
  ...{ givenName: 'Sara', fatherName: 'Girma', grandfatherName: 'Wolde' },
};
const DIED = { status: 'Terminated', statusSince: '01/01/2018', terminationReason: 'Death' };
const KIDUS = { givenName: 'Kidus', fatherName: 'Alemu', grandfatherName: 'Tola' };
const NAMES_KIDUS: TypedPerson = {
  ...{ guardianGivenName: 'Kidus', guardianFatherName: 'Alemu', guardianGrandfatherName: 'Tola' },
  guardianPhone: '0955000001',
};

/** Hana, known only as the sister of a Learner, with Sara as her primary guardian. */
async function hanaAsSister(officer: TestClient): Promise<{ hana: string; sara: string }> {
  const brother = await register(officer, {
    ...{ ...YONAS, fatherName: 'Dawit', grandfatherName: 'Alemu' },
  });
  const add = async (personId: string, name: string, relative: object, isPrimary: boolean) => {
    const { status, body } = await officer.post(`/api/people/${personId}/family`, {
      relationshipId: await relationship(officer, name),
      relative: { kind: 'new', notDuplicateOf: [], ...relative },
      isPrimaryGuardian: isPrimary,
    });
    if (status !== 204) throw new Error(`Not connected: ${status} ${JSON.stringify(body)}`);
    return (await familyOf(officer, personId)).relatives[0].personId as string;
  };
  const { givenName, fatherName, grandfatherName } = HANA;
  const names = { givenName, fatherName, grandfatherName };
  const hana = await add(brother, 'Sibling', { ...names, phones: [] }, false);
  return { hana, sara: await add(hana, 'Parent', SARA, true) };
}

describe('someone on record only for another person, who has a primary guardian', () => {
  test('gets the guardian of the row in their place, as by hand', async ({ system }) => {
    const officer = await signIn(system);
    const { guardian: sara } = await registerWithGuardian(officer, HANA);
    const abel = await register(officer, { ...bornOn(YONAS, '1950-10-20'), givenName: 'Abel' });
    expect((await tie(officer, sara, 'Guardian', abel, true)).status).toBe(204);
    const { id } = await check(officer, peopleFile({ ...SARA_ROW, ...NAMES_KIDUS }, YONAS_ROW));
    await decide(officer, id, 2, 'same');

    const { commit: saved, waiting } = await commit(officer, id, [2, 3]);

    expect([saved, waiting]).toMatchObject([{ rows: 2, registered: 2, guardians: 1 }, []]);
    expect((await familyOf(officer, sara)).relatives).toMatchObject([
      { ...KIDUS, isPrimaryGuardian: true },
      { givenName: 'Abel', isPrimaryGuardian: false, isResponsible: true },
    ]);
    const notices = (await rowsOf(officer, id)).map((row) => row.notices);
    expect(notices.map((some) => some.includes('guardian_replaced'))).toEqual([true, false]);
    const ended = await auditEntries(system, 'family.tie_ended');
    expect(ended.map(({ person_id }) => person_id).sort()).toEqual([sara, abel].sort());
  });

  test('is accepted with the guardian who is there already', async ({ system }) => {
    const officer = await signIn(system);
    const { hana, sara } = await hanaAsSister(officer);
    const consent = { consentMethod: 'On paper', consentDate: '01/03/2019' };
    const { id } = await check(officer, peopleFile({ ...HANA_ROW, ...consent }));
    await decide(officer, id, 2, 'same');

    const { commit: saved } = await commit(officer, id, [2]);

    expect(saved).toMatchObject({ registered: 1, guardians: 0 });
    const family = await familyOf(officer, hana);
    expect(family.relatives.filter((one: object) => 'isPrimaryGuardian' in one)).toHaveLength(2);
    expect(family.relatives[0]).toMatchObject({ personId: sara, isPrimaryGuardian: true });
    expect(family.consents).toMatchObject([{ method: 'written', givenOn: '2026-11-10' }]);
    expect((await rowsOf(officer, id))[0].notices).not.toContain('guardian_replaced');
  });

  test('keeps what a parent is to them who becomes the primary guardian', async ({ system }) => {
    const officer = await signIn(system);
    const { hana, sara } = await hanaAsSister(officer);
    const abel = await register(officer, { ...bornOn(YONAS, '1980-10-20'), givenName: 'Abel' });
    // Sara stays a parent, and Abel is the primary guardian until the row names Sara.
    expect((await tie(officer, hana, 'Guardian', abel, true)).status).toBe(204);
    const { id } = await check(officer, peopleFile(HANA_ROW));
    await decide(officer, id, 2, 'same');

    expect((await commit(officer, id, [2])).commit).toMatchObject({ registered: 1 });

    const { relatives } = await familyOf(officer, hana);
    expect(relatives[0]).toMatchObject({
      ...{ personId: sara, isPrimaryGuardian: true },
      relationshipId: await relationship(officer, 'Parent'),
    });
    expect(
      relatives.filter((one: { isPrimaryGuardian: boolean }) => one.isPrimaryGuardian),
    ).toEqual([relatives[0]]);
  });

  test('goes back if the guardian of the row is their sister, while others enter', async ({
    system,
  }) => {
    const officer = await signIn(system);
    const { hana } = await hanaAsSister(officer);
    const meron = await register(officer, {
      ...bornOn(YONAS, '1980-10-20'),
      ...{ givenName: 'Meron', fatherName: 'Dawit', grandfatherName: 'Alemu' },
      contact: { phones: ['0966000001'] },
    });
    expect((await tie(officer, hana, 'Sibling', meron)).status).toBe(204);
    const names = {
      ...{ guardianGivenName: 'Meron', guardianFatherName: 'Dawit' },
      ...{ guardianGrandfatherName: 'Alemu', guardianPhone: '0966000001' },
    };
    const { id } = await check(officer, peopleFile({ ...HANA_ROW, ...names }, REGULAR_ROW));
    await decide(officer, id, 2, ({ about, person }) =>
      person!.id === (about === 'person' ? hana : meron) ? 'same' : 'other',
    );

    expect(await commit(officer, id, [2, 3])).toMatchObject({
      ...{ commit: { rows: 1 }, waiting: [{ number: 2, state: 'error' }] },
    });
    expect(await problemsOf(officer, id, 2)).toEqual([
      { column: 'guardianGivenName', code: 'import.guardian_is_relative' },
    ]);

    // What the text advises.
    const [{ id: tieId }] = (await familyOf(officer, hana)).relatives.filter(
      ({ personId }: { personId: string }) => personId === meron,
    );
    const path = `/api/people/${hana}/family/${tieId}/primary-guardian`;
    expect((await officer.put(path)).status).toBe(204);
    await decide(officer, id, 2, ({ person }) =>
      [hana, meron].includes(person!.id) ? 'same' : 'other',
    );
    expect((await commit(officer, id, [2])).commit).toMatchObject({ registered: 1 });
  });
});

describe('someone who is recorded as dead', () => {
  test('in the same file does not become a primary guardian', async ({ system }) => {
    const officer = await signIn(system);
    const { answer, batchId } = await importPeople(
      officer,
      { ...SARA_ROW, ...DIED },
      HANA_ROW,
      YONAS_ROW,
    );

    expect(answer).toMatchObject({ commit: { rows: 2 }, waiting: [{ number: 3, state: 'error' }] });
    expect(await problemsOf(officer, batchId, 3)).toEqual([
      { column: 'guardianGivenName', code: 'family.guardian_dead' },
    ]);
  });

  test('in the register does not either', async ({ system }) => {
    const officer = await signIn(system);
    await importPeople(officer, { ...SARA_ROW, ...DIED });
    const { answer, batchId } = await importPeople(officer, HANA_ROW);

    expect(answer).toMatchObject({ commit: null, waiting: [{ number: 2, state: 'error' }] });
    expect(await problemsOf(officer, batchId, 2)).toEqual([
      { column: 'guardianGivenName', code: 'family.guardian_dead' },
    ]);
  });

  test('stays the guardian they were, but gave no consent after the death', async ({ system }) => {
    const officer = await signIn(system);
    const { hana, sara } = await hanaAsSister(officer);
    await officer.post('/api/people', {
      ...{ ...bornOn(YONAS, '1982-10-20'), ...SARA, contact: { phones: [] } },
      ...{ onRecordAs: sara, notDuplicateOf: [] },
    });
    await fileForm(officer, sara, FIRST_SEMESTER);
    const head = await signInAsHrHead(system);
    system.clock.advance({ days: 2 });
    await record(head, sara, await termination(head, '2026-12-22', 'death'));
    system.clock.advance({ days: 2 });
    const consentOn = (day: string) => ({ consentMethod: 'On paper', consentDate: day });
    const late = await signIn(system);
    // 14 Tahsas 2019 is 2026-12-23, and 12 Tahsas is 2026-12-21.
    const first = await check(late, peopleFile({ ...HANA_ROW, ...consentOn('14/04/2019') }));
    await decide(late, first.id, 2, 'same');
    await commit(late, first.id, [2]);
    expect(await problemsOf(late, first.id, 2)).toEqual([
      { column: 'consentDate', code: 'family.consent_after_death' },
    ]);

    const second = await check(late, peopleFile({ ...HANA_ROW, ...consentOn('12/04/2019') }));
    await decide(late, second.id, 2, 'same');
    expect((await commit(late, second.id, [2])).commit).toMatchObject({ registered: 1 });
    expect((await familyOf(late, hana)).consents).toHaveLength(1);
  });
});

test('no person has two primary guardians after any of this', async ({ system }) => {
  const officer = await signIn(system);
  const { hana } = await hanaAsSister(officer);
  const { id } = await check(officer, peopleFile({ ...HANA_ROW, ...NAMES_KIDUS }));
  await decide(officer, id, 2, 'same');
  await commit(officer, id, [2]);
  const [found] = (await queryAsOwner(
    system.database,
    `SELECT count(*)::int AS guardians FROM people.family_tie
     WHERE person_id = '${hana}' AND is_primary_guardian AND ended_at IS NULL`,
  )) as { guardians: number }[];
  expect(found!.guardians).toBe(1);
});
