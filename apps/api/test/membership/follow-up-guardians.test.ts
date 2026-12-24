import { expect } from 'vitest';
import type { TestClient } from '../support/client.ts';
import { record, signInAsHrHead, termination } from '../support/decisions.ts';
import { depart } from '../support/departures.ts';
import { correctBirth, edit } from '../support/editing.ts';
import { familyOf, guardedBy, tie } from '../support/family.ts';
import { followUp, listed } from '../support/follow-up.ts';
import { CHILD_FORM, fileForm, FIRST_SEMESTER, registerMember } from '../support/membership.ts';
import { bornOn, HANA, register, YONAS } from '../support/people.ts';
import type { TestSystem } from '../support/system.ts';
import { test } from '../support/test.ts';
import { CHILDREN, signInWith } from '../support/users.ts';

/** Children whose primary guardian has died, so that nobody can answer for them. */

const TODAY = '2026-12-20';

/** A Member who looks after Hana, and dies. */
async function orphan(system: TestSystem, child: object = HANA) {
  const officer = await signInWith(system, { role: 'records_officer' });
  const abel = await registerMember(
    officer,
    { ...bornOn(YONAS, '1980-10-20'), givenName: 'Abel' },
    FIRST_SEMESTER,
  );
  const hana = await register(officer, { ...child, ...guardedBy(abel.id) });
  const before = await missingOf(officer, hana);
  const head = await signInAsHrHead(system);
  await record(head, abel.id, await termination(head, TODAY, 'death'));
  return { officer, abel: abel.id, hana, before };
}

/** Whether each relative has died, by name, as far as this user is told. */
const deathsSeenBy = async (browser: TestClient, id: string) =>
  Object.fromEntries(
    (await familyOf(browser, id)).relatives
      .filter((relative: object) => 'hasDied' in relative)
      .map(({ givenName, hasDied }: Record<string, unknown>) => [givenName, hasDied]),
  );

const missingOf = async (browser: TestClient, id: string): Promise<string[]> =>
  (await browser.get(`/api/people/${id}`)).body.missing;

test('a child whose primary guardian died lacks one, until another takes the place', async ({
  system,
}) => {
  const { officer, abel, hana, before } = await orphan(system);
  expect(before).not.toContain('primaryGuardian');

  expect(await missingOf(officer, hana)).toEqual(['primaryGuardian', 'guardianPhone', ...before]);
  expect((await familyOf(officer, hana)).relatives).toMatchObject([
    { personId: abel, isPrimaryGuardian: true, hasDied: true },
  ]);
  // The Section Head sees the name of the father, who is in another Section, but not his Status.
  const sectionHead = await signInWith(system, { role: 'section_head', sectionId: CHILDREN });
  const [father] = (await familyOf(sectionHead, hana)).relatives;
  expect([father.givenName, father.personId, 'hasDied' in father]).toEqual(['Abel', null, false]);
  const list = await followUp(officer, 'guardians');
  expect(list).toMatchObject({ total: 1, items: [{ id: hana, givenName: 'Hana' }] });
  // Neither the age nor who died. That is in the profile, where each view of a child is logged.
  expect(JSON.stringify(list)).not.toMatch(/birth|age"|Abel/i);

  const sara = await register(officer, { ...bornOn(YONAS, '1982-01-01'), givenName: 'Sara' });
  expect((await tie(officer, hana, 'Parent', sara, true)).status).toBe(204);
  expect(await missingOf(officer, hana)).toEqual(before);
  expect(await listed(officer, 'guardians')).toEqual([]);
  expect((await familyOf(officer, hana)).relatives).toMatchObject([
    { personId: sara, hasDied: false },
    // Another guardian has taken his place, so his death is for those who see decisions again.
    { personId: abel },
  ]);
  expect(await deathsSeenBy(officer, hana)).toEqual({ Sara: false });
  const hrOfficer = await signInWith(system, { role: 'hr_officer' });
  expect(await deathsSeenBy(hrOfficer, hana)).toEqual({ Sara: false, Abel: true });
});

test('of any other relative, only those who see the reasons of decisions learn of a death', async ({
  system,
}) => {
  const officer = await signInWith(system, { role: 'records_officer' });
  const adult = (givenName: string) => ({ ...bornOn(YONAS, '1980-10-20'), givenName });
  const marta = await register(officer, adult('Marta'));
  const { id: dawit } = await registerMember(officer, adult('Dawit'), FIRST_SEMESTER);
  const learner = await register(officer, adult('Elias'));
  await tie(officer, marta, 'Sibling', dawit);
  await tie(officer, marta, 'Sibling', learner);
  const hrOfficer = await signInWith(system, { role: 'hr_officer' });
  const head = await signInAsHrHead(system);
  await record(head, dawit, await termination(head, TODAY, 'death'));
  await depart(hrOfficer, learner, TODAY, 'died');

  const { sectionId } = (await officer.get(`/api/people/${marta}`)).body;
  for (const other of [officer, await signInWith(system, { role: 'section_head', sectionId })]) {
    // They may open the profile of each, but whether somebody died is not said there either.
    const { relatives } = await familyOf(other, marta);
    expect(relatives).toMatchObject([{ personId: dawit }, { personId: learner }]);
    expect(await deathsSeenBy(other, marta)).toEqual({});
  }
  for (const one of [hrOfficer, head]) {
    expect(await deathsSeenBy(one, marta)).toEqual({ Dawit: true, Elias: true });
  }
});

test('the register finds the child as incomplete for that alone', async ({ system }) => {
  const { officer, hana } = await orphan(system);
  const { items } = (await officer.get('/api/people?profile=incomplete')).body;
  expect(items.map(({ id }: { id: string }) => id)).toContain(hana);
});

test('whatever else is corrected about the child is saved before there is a new guardian', async ({
  system,
}) => {
  // The phone of the father is the only one they have.
  const { officer, abel, hana } = await orphan(system, { ...HANA, contact: { phones: [] } });

  expect((await edit(officer, hana, { baptismalName: 'Kidane' })).status).toBe(204);
  expect((await edit(officer, abel, { baptismalName: 'Kidane' })).status).toBe(204);
  await correctBirth(officer, hana, '2016-11-01');
  expect(await listed(officer, 'guardians')).toEqual([hana]);
});

test('nobody is listed who is 18, or who has left the school', async ({ system }) => {
  // 18 on the next day.
  const { officer, hana } = await orphan(system, bornOn(HANA, '2008-12-21') as typeof HANA);
  const liya = await orphan(system, { ...HANA, givenName: 'Liya' });
  await fileForm(officer, liya.hana, CHILD_FORM);
  expect(await listed(officer, 'guardians')).toEqual([hana, liya.hana]);
  const head = await signInAsHrHead(system);
  await record(head, liya.hana, await termination(head, TODAY));
  expect(await listed(officer, 'guardians')).toEqual([hana]);

  system.clock.advance({ days: 1 });
  const later = await signInWith(system, { role: 'hr_officer' });
  expect(await listed(later, 'guardians')).toEqual([]);
});
