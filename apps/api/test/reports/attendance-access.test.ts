import type { SessionDetails } from '@wbssms/shared/attendance';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { correct, createProgram } from '../support/attendance.ts';
import {
  answersTo,
  byName,
  historyOf,
  hold,
  numbers,
  peopleOf,
  sessionsOf,
  summaryOf,
} from '../support/attendance-reports.ts';
import type { TestClient } from '../support/client.ts';
import { leave, record, signInAsHrHead } from '../support/decisions.ts';
import { CHILD_FORM, registerMember } from '../support/membership.ts';
import { HANA, moveToSection, register } from '../support/people.ts';
import { JUNIORS } from '../support/settings.ts';
import { startTestSystem, type TestSystem } from '../support/system.ts';
import { CHILDREN, signInWith, YOUTH } from '../support/users.ts';

/**
 * Three Sundays for Children, one for Children and Juniors together, and an open Program.
 * Hana comes to all. Abel is On Leave on the first and moves to Juniors before the third. Beza was
 * Absent on the first two, and it is recorded later that she had been in Juniors all the time.
 */
let system: TestSystem;
let officer: TestClient;
let head: TestClient;
let juniorsHead: TestClient;
let [hana, abel, beza] = ['', '', ''];
let [first, second, together, liturgySession] = ['', '', '', ''];
beforeAll(async () => {
  system = await startTestSystem();
  // Long enough to correct the first Sunday at the end of January. It counts when a Session closes.
  const administrator = await system.signInAsAdministrator();
  await administrator.patch('/api/settings/thresholds', { lockingDays: 90 });
  officer = await signInWith(system, { role: 'hr_officer' });
  hana = await register(officer, HANA);
  abel = (await registerMember(officer, { ...HANA, givenName: 'Abel' }, CHILD_FORM)).id;
  beza = await register(officer, { ...HANA, givenName: 'Beza' });
  await record(await signInAsHrHead(system), abel, leave('2026-12-20', '2026-12-21'));
  const lesson = await createProgram(system, 'Children', [CHILDREN]);
  const both = await createProgram(system, 'Both', [CHILDREN, JUNIORS]);
  const juniors = await createProgram(system, 'Only Juniors', [JUNIORS]);
  const liturgy = await createProgram(system, 'Sunday liturgy');
  first = await hold(system, officer, lesson, '2026-12-20', { present: [hana] });
  second = await hold(system, officer, lesson, '2026-12-27', { present: [hana, abel] });
  await moveToSection(system, abel, JUNIORS, '2027-01-03');
  await moveToSection(system, beza, JUNIORS, '2026-12-20');
  await hold(system, officer, lesson, '2027-01-03', { present: [hana] });
  together = await hold(system, officer, both, '2027-01-10', { present: [hana], late: [abel] });
  liturgySession = await hold(system, officer, liturgy, '2027-01-17', { present: [hana] });
  await hold(system, officer, juniors, '2027-01-24', { present: [abel] });
  system.clock.set('2027-01-31T09:00:00Z');
  officer = await signInWith(system, { role: 'hr_officer' });
  head = await signInWith(system, { role: 'section_head', sectionId: CHILDREN });
  juniorsHead = await signInWith(system, { role: 'section_head', sectionId: JUNIORS });
});
afterAll(() => system.stop());

describe('each role', () => {
  const every = (status: number) => ({
    ...{ programs: status, summary: status, sessions: status, people: status, history: status },
    ...{ summaryFile: status, sessionsFile: status, peopleFile: status },
  });
  const school = (status: number) => ({ school: status, schoolFile: status });

  test.each([
    ['records_officer', 200, 200],
    ['hr_officer', 200, 200],
    ['hr_head', 200, 200],
    ['section_head', 200, 403],
    ['auditor', 403, 200],
    ['attendance_operator', 403, 403],
    ['system_administrator', 403, 403],
  ] as const)('%s', async (role, reports, totals) => {
    const browser = await signInWith(system, {
      role,
      ...(role === 'section_head' && { sectionId: CHILDREN }),
    });
    expect(await answersTo(browser, hana)).toEqual({ ...every(reports), ...school(totals) });
  });

  test('a stranger is asked to sign in', async () => {
    expect(await answersTo(system.client(), hana)).toEqual({ ...every(401), ...school(401) });
  });
});

describe('a Section Head', () => {
  test('gets the people of the own Section on the day of each Session, and no others', async () => {
    expect(byName(await peopleOf(officer))).toEqual({
      Abel: [2, 1, 1, 0, 0, 100, 0],
      Beza: [0, 0, 0, 4, 0, 0, 4],
      Hana: [4, 0, 0, 0, 1, 100, 0],
    });
    // Of Abel only the first two Sundays, and of Beza nothing.
    expect(byName(await peopleOf(head))).toEqual({
      Abel: [1, 0, 1, 0, 0, 100, 0],
      Hana: [4, 0, 0, 0, 1, 100, 0],
    });
    expect(byName(await peopleOf(juniorsHead))).toEqual({
      Abel: [1, 1, 0, 0, 0, 100, 0],
      Beza: [0, 0, 0, 2, 0, 0, 2],
    });
    expect(byName(await peopleOf(head, { sectionId: JUNIORS }))).toEqual({});
  });

  test('sees who has left as they were then, and cannot open them', async () => {
    const { items } = await peopleOf(head);
    expect(
      items.map(({ person, mayOpen }) => [person.givenName, person.sectionId, mayOpen]),
    ).toEqual([
      ['Abel', CHILDREN, false],
      ['Hana', CHILDREN, true],
    ]);
  });

  test('gets the same numbers as on the page of the Session, with no hint of who has moved', async () => {
    const { items } = await sessionsOf(head);
    // Those of the own Section and of both, and of the open one because Hana came.
    expect(items.map(({ program }) => program.name)).toEqual([
      ...['Sunday liturgy', 'Both', 'Children', 'Children', 'Children'],
    ]);
    for (const id of [first, second]) {
      const page = (await head.get(`/api/attendance/sessions/${id}`)).body as SessionDetails;
      const { excused, absent } = items.find((item) => item.id === id)!;
      expect([excused + absent, excused]).toEqual([
        page.closing!.didNotCome,
        page.closing!.excused,
      ]);
    }
    expect(numbers(items.find(({ id }) => id === second)!)).toEqual([2, 0, 0, 0, 0]);
    expect(numbers(items.find(({ id }) => id === together)!)).toEqual([1, 0, 0, 0, 0]);

    const { bySection, total, sessions } = await summaryOf(head);
    expect(bySection.map(({ sectionId }) => sectionId)).toEqual([CHILDREN]);
    expect([sessions, ...numbers(total)]).toEqual([5, 5, 0, 1, 0, 1]);
  });

  test('is told of no Session elsewhere at which nobody of the own Section was', async () => {
    const { items } = await sessionsOf(juniorsHead);
    expect(items.map(({ program }) => program.name)).toEqual(['Only Juniors', 'Both']);
    expect(items.some(({ id }) => id === liturgySession)).toBe(false);
    const { items: programs } = (await juniorsHead.get('/api/reports/attendance/programs')).body;
    expect(programs.map(({ name }: { name: string }) => name)).toEqual([
      ...['Both', 'Only Juniors', 'Sunday liturgy'],
    ]);
  });

  test('sees the history of the own people, from the days in the own Section', async () => {
    const own = await historyOf(head, hana);
    expect(own.total).toBe(5);
    const { items, total } = await historyOf(juniorsHead, abel);
    expect(items.map(({ program, status }) => [program.name, status])).toEqual([
      ['Only Juniors', 'present'],
      ['Both', 'late'],
    ]);
    expect(total).toBe(2);
    expect((await historyOf(officer, abel)).total).toBe(4);
    // Abel has moved on, and an id of nobody gets the same answer.
    for (const id of [abel, '00000000-0000-4000-8000-000000000000']) {
      const { from, to } = { from: '2026-12-01', to: '2027-01-31' };
      const { status, body } = await head.get(`/api/attendance/people/${id}?from=${from}&to=${to}`);
      expect([status, body.code]).toEqual([403, 'app.no_access']);
    }
  });
});

test('an officer of one Section gets no more than its Section Head', async () => {
  const limited = await signInWith(system, { role: 'hr_officer', sectionId: CHILDREN });
  for (const report of [peopleOf, sessionsOf, summaryOf]) {
    expect(await report(limited)).toEqual(await report(head));
  }
  const nowhere = await signInWith(system, { role: 'section_head', sectionId: YOUTH });
  expect((await peopleOf(nowhere)).total).toBe(0);
  expect((await sessionsOf(nowhere)).total).toBe(0);
});

test('a role in one Section and another for totals do not add up to more names', async () => {
  const browser = await signInWith(
    system,
    { role: 'section_head', sectionId: CHILDREN },
    { role: 'auditor' },
  );
  expect(await peopleOf(browser)).toEqual(await peopleOf(head));
  expect((await browser.get('/api/reports/school/attendance?year=2019')).status).toBe(200);
});

test('a correction judges by the Section on record now, and the reports follow it', async () => {
  // Beza was in Juniors on the first Sunday after all, so this makes her a guest of the lesson.
  system.clock.set('2027-01-31T09:00:00Z');
  expect((await correct(officer, first, beza, 'present')).status).toBe(204);

  expect(byName(await peopleOf(juniorsHead)).Beza).toEqual([0, 0, 0, 2, 1, 0, 2]);
  expect(byName(await peopleOf(head)).Beza).toBeUndefined();
});
