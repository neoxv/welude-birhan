import { afterEach, beforeEach, expect, test } from 'vitest';
import type { TestClient } from '../support/client.ts';
import { edit } from '../support/editing.ts';
import { familyOf, guardedBy, registerWithGuardian, tie } from '../support/family.ts';
import { comparisonOf, join, merge } from '../support/merging.ts';
import { bornOn, HANA, register, SARA, YONAS } from '../support/people.ts';
import { startTestSystem, type TestSystem } from '../support/system.ts';
import { signInWith } from '../support/users.ts';

/** The families of two records that are joined. */

let system: TestSystem;
let officer: TestClient;
beforeEach(async () => {
  system = await startTestSystem();
  officer = await signInWith(system, { role: 'records_officer' });
});
afterEach(() => system.stop());

const adult = (givenName: string, phone: string) =>
  register(officer, {
    ...bornOn(YONAS, '1980-01-01'),
    ...{ givenName, contact: { phones: [phone] } },
  });
const relativesOf = async (id: string) =>
  (await familyOf(officer, id)).relatives.map(
    ({ givenName, isPrimaryGuardian }: { givenName: string; isPrimaryGuardian: boolean }) => [
      ...[givenName, isPrimaryGuardian],
    ],
  );

test('a guardian who was written down twice looks after all the children', async () => {
  const hana = await registerWithGuardian(officer, HANA);
  const abel = await registerWithGuardian(
    officer,
    { ...HANA, givenName: 'Abel' },
    { ...SARA, phones: ['0933 00 00 09'] },
  );
  const given = { tieId: abel.tie, method: 'written', givenOn: '2026-12-01' };
  expect((await officer.post(`/api/people/${abel.child}/consents`, given)).status).toBe(204);

  await join(
    officer,
    { kept: hana.guardian, merged: abel.guardian },
    { choices: { phones: 'both' } },
  );

  const { dependants } = await familyOf(officer, hana.guardian);
  expect(dependants.map(({ givenName }: { givenName: string }) => givenName)).toEqual([
    ...['Abel', 'Hana'],
  ]);
  const ofAbel = await familyOf(officer, abel.child);
  expect(ofAbel.relatives[0]).toMatchObject({
    ...{ personId: hana.guardian, isPrimaryGuardian: true },
    phones: ['+251933000001', '+251933000009'],
  });
  expect(ofAbel.consents).toMatchObject([{ givenBy: { givenName: 'Sara' }, method: 'written' }]);
});

test('of two primary guardians the officer chooses one, and the other stays a relative', async () => {
  const one = await registerWithGuardian(officer, HANA);
  const other = await registerWithGuardian(officer, HANA, {
    ...{ givenName: 'Dawit', fatherName: 'Alemu', grandfatherName: 'Desta' },
    phones: ['0944 00 00 01'],
  });
  const pair = { kept: one.child, merged: other.child };
  expect((await comparisonOf(officer, pair.kept, pair.merged)).outcome.needsPrimaryGuardian).toBe(
    true,
  );
  const without = await merge(officer, pair, { primaryGuardianOf: null });
  expect([without.status, without.body.fields[0].path]).toEqual([400, 'primaryGuardianOf']);

  await join(officer, pair, { primaryGuardianOf: other.child });

  expect(await relativesOf(one.child)).toEqual([
    ['Dawit', true],
    ['Sara', false],
  ]);
});

test('of two ties to the same relative the one that says more goes on', async () => {
  const mother = await adult('Marta', '0955 00 00 01');
  const guarded = await register(officer, { ...HANA, ...guardedBy(mother) });
  const other = await registerWithGuardian(officer, HANA);
  expect((await tie(officer, other.child, 'Parent', mother)).status).toBe(204);

  await join(officer, { kept: other.child, merged: guarded }, { primaryGuardianOf: guarded });

  expect(await relativesOf(other.child)).toEqual([
    ['Marta', true],
    ['Sara', false],
  ]);
});

test('two people on record as family of each other are not joined', async () => {
  const [abel, marta] = [
    await adult('Abel', '0955 00 00 02'),
    await adult('Marta', '0955 00 00 03'),
  ];
  await tie(officer, abel, 'Spouse', marta);
  const { status, body } = await merge(officer, { kept: abel, merged: marta });
  expect([status, body.code]).toEqual([409, 'merging.related']);

  // Once that is found to be wrong and ended, it still says what was so, but not of one person.
  const [{ id }] = (await familyOf(officer, abel)).relatives;
  await officer.delete(`/api/people/${abel}/family/${id}`);
  await join(officer, { kept: abel, merged: marta });
  expect(await relativesOf(abel)).toEqual([]);
});

test('nobody is left without a phone, or in the care of a minor, and nothing changes', async () => {
  const { guardian } = await registerWithGuardian(officer, HANA);
  // Sara once more, whose birth date makes her a child.
  const young = await registerWithGuardian(
    officer,
    {
      ...bornOn(HANA, '2012-01-01'),
      ...{ givenName: 'Sara', fatherName: 'Girma', grandfatherName: 'Wolde' },
    },
    { ...SARA, givenName: 'Liya', phones: ['0933 00 00 07'] },
  );
  const pair = { kept: guardian, merged: young.child };
  const refused = await merge(officer, pair);
  expect([refused.status, refused.body.code]).toEqual([400, 'family.guardian_under_18']);
  expect((await officer.get(`/api/people/${young.child}`)).body.id).toBe(young.child);
  expect(await relativesOf(young.child)).toEqual([['Liya', true]]);

  const [one, two] = [await adult('Abel', '0955 00 00 02'), await adult('Abel', '0955 00 00 03')];
  await edit(officer, one, { placeOfBirth: 'Adama' });
  const phones = await merge(officer, { kept: one, merged: two }, { choices: { phones: one } });
  expect(phones.status).toBe(200);
});
