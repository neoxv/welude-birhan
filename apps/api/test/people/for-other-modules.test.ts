import { afterEach, beforeEach, expect, test } from 'vitest';
import type { TestClient } from '../support/client.ts';
import { ExampleRosterModule } from '../support/example-roster.ts';
import {
  CHILD_FORM,
  fileForm,
  PERMANENT_FORM,
  registerMember,
  TRANSFER,
} from '../support/membership.ts';
import { bornOn, HANA, moveToSection, register, YONAS } from '../support/people.ts';
import { found } from '../support/searching.ts';
import { JUNIORS } from '../support/settings.ts';
import { startTestSystem, type TestSystem } from '../support/system.ts';
import { CHILDREN, signInWith, YOUTH } from '../support/users.ts';

/** What the people module offers to the others, asked for by the example Roster. */

let system: TestSystem;
let officer: TestClient;
beforeEach(async () => {
  system = await startTestSystem({ modules: [ExampleRosterModule] });
  officer = await signInWith(system, { role: 'records_officer' });
});
afterEach(() => system.stop());

const roster = async (sectionIds: string[], day?: string) => {
  const { body } = await officer.get(
    `/api/example-roster/sections?ids=${sectionIds.join(',')}${day ? `&day=${day}` : ''}`,
  );
  return body.items.map(({ givenName }: { givenName: string }) => givenName);
};

test('the people of some Sections on a day, before and after a change of Section', async () => {
  const hana = await register(officer, HANA);
  await register(officer, YONAS);
  await register(officer, { ...HANA, givenName: 'Abel' });
  await register(officer, bornOn(HANA, '2025-01-01'));
  await moveToSection(system, hana, JUNIORS, '2026-12-27');

  expect(await roster([CHILDREN])).toEqual(['Abel', 'Hana']);
  expect(await roster([CHILDREN, YOUTH])).toEqual(['Abel', 'Hana', 'Yonas']);
  expect(await roster([JUNIORS], '2026-12-26')).toEqual([]);
  expect(await roster([JUNIORS], '2026-12-27')).toEqual(['Hana']);
  expect(await roster([CHILDREN], '2026-12-27')).toEqual(['Abel']);
  // Nobody was registered yet.
  expect(await roster([CHILDREN, YOUTH], '2026-12-19')).toEqual([]);
});

test('people by id, as they were on a day', async () => {
  const hana = await register(officer, HANA);
  const nobody = crypto.randomUUID();
  await moveToSection(system, hana, JUNIORS, '2026-12-27');
  const ask = async (day: string) =>
    (await officer.get(`/api/example-roster/people?ids=${nobody},${hana}&day=${day}`)).body.items;

  const names = { givenName: 'Hana', fatherName: 'Dawit', grandfatherName: 'Alemu' };
  const birthDate = HANA.personal.birthDate;
  const none = { isFormerLearner: false, memberNumber: null, category: null, status: null };
  expect(await ask('2026-12-20')).toEqual([
    { id: hana, ...names, birthDate, sectionId: CHILDREN, isLearner: true, ...none },
  ]);
  expect(await ask('2026-12-27')).toEqual([
    { id: hana, ...names, birthDate, sectionId: JUNIORS, isLearner: true, ...none },
  ]);
  expect(await ask('2026-12-19')).toEqual([
    { id: hana, ...names, birthDate, sectionId: null, isLearner: false, ...none },
  ]);
});

test('the standing of people is that of the day, by id and by Section', async () => {
  const { id, memberNumber } = await registerMember(officer, YONAS, TRANSFER);
  const learner = await register(officer, YONAS);
  system.clock.set('2027-01-19T09:00:00Z');
  await fileForm(officer, id, PERMANENT_FORM);
  const ask = async (question: string, day: string) => {
    const { items } = (await officer.get(`/api/example-roster/${question}&day=${day}`)).body;
    return items
      .filter((item: { id: string }) => item.id === id)
      .map((item: { [field: string]: unknown }) => [
        ...[item.memberNumber, item.category, item.status, item.isLearner],
      ]);
  };

  for (const question of [`people?ids=${id},${learner}`, `sections?ids=${YOUTH}`]) {
    expect(await ask(question, '2027-01-18')).toEqual([
      [memberNumber, 'candidate', 'probation', false],
    ]);
    expect(await ask(question, '2027-03-19')).toEqual([
      [memberNumber, 'regular', 'probation', false],
    ]);
    expect(await ask(question, '2027-03-20')).toEqual([[memberNumber, 'regular', 'active', false]]);
  }
  // On a day before they joined they were not a Member, and not registered either.
  expect(await ask(`people?ids=${id}`, '2026-12-19')).toEqual([[null, null, null, false]]);
});

test('a report finds the people whom the same search of the register finds', async () => {
  const hana = await registerMember(officer, HANA, CHILD_FORM);
  await registerMember(officer, YONAS, TRANSFER);
  await register(officer, { ...YONAS, givenName: 'Abel' });
  await moveToSection(system, hana.id, JUNIORS, '2026-12-27');
  const report = async (browser: TestClient, wanted: object, day?: string) => {
    const { status, body } = await browser.post('/api/example-roster/report', {
      search: wanted,
      day,
    });
    if (status !== 200) return [status, body.code];
    return body.items.map(({ givenName }: { givenName: string }) => givenName);
  };

  for (const wanted of [
    ...[{}, { text: 'yonas' }, { text: 'Tesfay' }, { sectionId: YOUTH }, { kind: 'learner' }],
    ...[{ maxAge: 17 }, { gender: 'male' }, { profile: 'incomplete' }, { category: 'child' }],
  ]) {
    const inRegister = await found(officer, wanted);
    expect((await report(officer, wanted)).sort(), JSON.stringify(wanted)).toEqual(
      inRegister.sort(),
    );
  }
  // On another day, by where people belonged and how old they were then.
  expect(await report(officer, { sectionId: CHILDREN })).toEqual(['Hana']);
  expect(await report(officer, { sectionId: CHILDREN }, '2026-12-27')).toEqual([]);
  expect(await report(officer, { sectionId: JUNIORS }, '2026-12-27')).toEqual(['Hana']);

  // As in the register, and only where they may see reports.
  const both = await signInWith(
    system,
    { role: 'system_administrator' },
    { role: 'section_head', sectionId: CHILDREN },
  );
  // Tigist is the HR Head who recorded the move.
  expect(await found(both, {})).toEqual(['Abel', 'Hana', 'Sara', 'Tigist', 'Yonas']);
  expect(await report(both, {})).toEqual(['Hana']);
  expect(await report(both, { maxAge: 99 })).toEqual(['Hana']);
  const administrator = await signInWith(system, { role: 'system_administrator' });
  expect(await report(administrator, {})).toEqual([]);
  expect(await report(administrator, { gender: 'male' })).toEqual([403, 'app.no_access']);
});

test('one person who must exist', async () => {
  const hana = await register(officer, HANA);

  expect((await officer.get(`/api/example-roster/person?id=${hana}`)).body.givenName).toBe('Hana');
  const { status, body } = await officer.get(
    `/api/example-roster/person?id=${crypto.randomUUID()}`,
  );
  expect([status, body.code]).toEqual([404, 'people.person_not_found']);
});
