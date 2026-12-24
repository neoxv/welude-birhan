import type { SessionPeople } from '@wbssms/shared/attendance';
import { Category, Status } from '@wbssms/shared/standing';
import { expect } from 'vitest';
import type { TestClient } from '../support/client.ts';
import { checkIn, createProgram, createSession, openSession } from '../support/attendance.ts';
import { readmission, record, signInAsHrHead, termination } from '../support/decisions.ts';
import {
  FIRST_SEMESTER,
  HONORARY_FORM,
  registerMember,
  setCategory,
  setStatus,
} from '../support/membership.ts';
import { bornOn, HANA, moveToSection, register, YONAS } from '../support/people.ts';
import { JUNIORS } from '../support/settings.ts';
import { test } from '../support/test.ts';
import { CHILDREN, signInWith, YOUTH } from '../support/users.ts';

const SESSIONS = '/api/attendance/sessions';

/** Who is expected at a Session and who came, by given name, as an HR Officer sees them. */
async function peopleAt(browser: TestClient, sessionId: string) {
  const { status, body } = await browser.get(`${SESSIONS}/${sessionId}/people`);
  expect(status).toBe(200);
  const { items } = body as SessionPeople;
  const names = (some: SessionPeople['items']) => some.map(({ person }) => person.givenName);
  return {
    expected: names(items.filter(({ isExpected }) => isExpected)),
    came: names(items.filter(({ record }) => record)),
  };
}

test('the Roster is everyone in the Sections of the Program, ordered by name', async ({
  system,
}) => {
  const officer = await signInWith(system, { role: 'hr_officer' });
  const yonas = await register(officer, YONAS);
  await register(officer, HANA);
  await register(officer, { ...HANA, givenName: 'Abel' });
  await register(officer, { ...bornOn(HANA, '2014-10-01'), givenName: 'Junior' });
  await register(officer, { ...bornOn(HANA, '2025-01-01'), givenName: 'Baby' });
  const both = await createProgram(system, 'Feast', [YOUTH, CHILDREN]);
  const id = await createSession(officer, both);

  expect((await peopleAt(officer, id)).expected).toEqual(['Abel', 'Hana', 'Yonas']);
  const { body } = await officer.get(`${SESSIONS}/${id}/people`);
  expect(body.withheld).toBe(0);
  expect(body.items[2]).toEqual({
    person: {
      id: yonas,
      givenName: 'Yonas',
      fatherName: 'Tesfaye',
      grandfatherName: 'Bekele',
      memberNumber: null,
      sectionId: YOUTH,
    },
    isExpected: true,
    record: null,
  });
  expect((await officer.get(`${SESSIONS}/${id}`)).body.missing).toBe(3);
});

test('an open Program has no Roster, only a list of who came', async ({ system }) => {
  const officer = await signInWith(system, { role: 'hr_officer' });
  await register(officer, HANA);
  const yonas = await register(officer, YONAS);
  const id = await openSession(officer, await createProgram(system, 'Sunday liturgy'));

  expect(await peopleAt(officer, id)).toEqual({ expected: [], came: [] });
  expect((await officer.get(`${SESSIONS}/${id}`)).body.missing).toBeNull();
  await checkIn(officer, id, yonas);

  expect(await peopleAt(officer, id)).toEqual({ expected: [], came: ['Yonas'] });
  expect((await officer.get(`${SESSIONS}/${id}`)).body).toMatchObject({ late: 1, missing: null });
});

test('the Roster is that of the day of the Session at the school, whenever it is read', async ({
  system,
}) => {
  const officer = await signInWith(system, { role: 'hr_officer' });
  await moveToSection(system, await register(officer, HANA), JUNIORS, '2026-12-25');
  const sessions: string[] = [];
  for (const [name, sectionId] of [
    ['Children', CHILDREN],
    ['Juniors', JUNIORS],
  ] as const) {
    const programId = await createProgram(system, name, [sectionId]);
    // The last minute of one day and the first of the next.
    for (const [date, time] of [
      ['2026-12-24', '23:59'],
      ['2026-12-25', '00:00'],
    ] as const) {
      sessions.push(await createSession(officer, programId, { date, time }));
    }
  }

  for (const now of ['2026-12-20T09:00:00Z', '2027-03-01T09:00:00Z']) {
    system.clock.set(now);
    const viewer = await signInWith(system, { role: 'hr_officer' });
    const rosters = [];
    for (const id of sessions) rosters.push((await peopleAt(viewer, id)).expected);
    expect(rosters).toEqual([['Hana'], [], [], ['Hana']]);
  }
});

test('someone who is not on the Roster can come too, and is told apart', async ({ system }) => {
  const officer = await signInWith(system, { role: 'hr_officer' });
  const hana = await register(officer, HANA);
  const yonas = await register(officer, YONAS);
  const id = await openSession(officer, await createProgram(system, 'Bible study', [YOUTH]));

  await checkIn(officer, id, hana);
  expect(await peopleAt(officer, id)).toEqual({ expected: ['Yonas'], came: ['Hana'] });
  expect((await officer.get(`${SESSIONS}/${id}`)).body).toMatchObject({ late: 1, missing: 1 });

  await checkIn(officer, id, yonas);
  expect(await peopleAt(officer, id)).toEqual({ expected: ['Yonas'], came: ['Yonas', 'Hana'] });
  expect((await officer.get(`${SESSIONS}/${id}`)).body).toMatchObject({ late: 2, missing: 0 });
});

test('Terminated, Special Regular and Honorary Members are not on the Roster, and all others are', async ({
  system,
}) => {
  const officer = await signInWith(system, { role: 'hr_officer' });
  const standings = new Map<string, string>();
  for (const category of Category.options) {
    for (const status of Status.options) {
      const { id } = await registerMember(officer, YONAS, FIRST_SEMESTER);
      await setCategory(system, id, category, '2026-12-20');
      await setStatus(system, id, status, '2026-12-20');
      standings.set(id, `${category} ${status}`);
    }
  }
  const programId = await createProgram(system, 'Bible study', [YOUTH]);
  const id = await createSession(officer, programId);

  const { items } = (await officer.get(`${SESSIONS}/${id}/people`)).body as SessionPeople;

  expect(items.map(({ person }) => standings.get(person.id)).sort()).toEqual([
    'candidate active',
    'candidate on_leave',
    'candidate probation',
    'candidate suspended',
    'child active',
    'child on_leave',
    'child probation',
    'child suspended',
    'regular active',
    'regular on_leave',
    'regular probation',
    'regular suspended',
  ]);
  expect((await officer.get(`${SESSIONS}/${id}`)).body.missing).toBe(12);
});

test('the Category and Status on the day of the Session decide, whenever the Roster is read', async ({
  system,
}) => {
  const officer = await signInWith(system, { role: 'hr_officer' });
  const member = async (givenName: string) =>
    (await registerMember(officer, { ...YONAS, givenName }, FIRST_SEMESTER)).id;
  const head = await signInAsHrHead(system);
  await record(head, await member('Leaving'), await termination(head, '2026-12-27'));
  await setCategory(system, await member('Longserving'), 'special_regular', '2026-12-27');
  const back = await member('Returning');
  await record(head, back, await termination(head, '2026-12-20'), readmission('2026-12-27'));
  const programId = await createProgram(system, 'Bible study', [YOUTH]);
  const [before, after] = [
    await createSession(officer, programId, { date: '2026-12-26' }),
    await createSession(officer, programId, { date: '2026-12-27' }),
  ];

  for (const now of ['2026-12-20T09:00:00Z', '2027-03-01T09:00:00Z']) {
    system.clock.set(now);
    const viewer = await signInWith(system, { role: 'hr_officer' });
    expect((await peopleAt(viewer, before)).expected).toEqual(['Leaving', 'Longserving']);
    expect((await peopleAt(viewer, after)).expected).toEqual(['Returning']);
  }
});

test('a Section Head learns from no Roster what is planned for someone', async ({ system }) => {
  const officer = await signInWith(system, { role: 'hr_officer' });
  const head = await signInAsHrHead(system);
  const member = async (givenName: string) =>
    (await registerMember(officer, { ...YONAS, givenName }, FIRST_SEMESTER)).id;
  await member('Staying');
  await record(head, await member('Leaving'), await termination(head, '2026-12-27'));
  await moveToSection(system, await member('Moving'), CHILDREN, '2026-12-27');
  await moveToSection(system, await register(officer, HANA), YOUTH, '2026-12-27');
  const programId = await createProgram(system, 'Bible study', [YOUTH]);
  const id = await createSession(officer, programId, { date: '2026-12-27' });
  const ofYouth = await signInWith(system, { role: 'section_head', sectionId: YOUTH });
  const missing = async () => (await ofYouth.get(`${SESSIONS}/${id}`)).body.missing;

  expect((await peopleAt(ofYouth, id)).expected).toEqual(['Leaving', 'Moving', 'Staying']);
  expect(await missing()).toBe(3);

  system.clock.set('2026-12-26T21:00:00Z');
  expect((await peopleAt(ofYouth, id)).expected).toEqual(['Hana', 'Staying']);
  expect(await missing()).toBe(2);
});

test('Special Regular and Honorary Members are checked in if they come', async ({ system }) => {
  const officer = await signInWith(system, { role: 'hr_officer' });
  const honorary = await registerMember(officer, { ...YONAS, givenName: 'Abel' }, HONORARY_FORM);
  const special = await registerMember(officer, { ...YONAS, givenName: 'Biruk' }, FIRST_SEMESTER);
  await setCategory(system, special.id, 'special_regular', '2026-12-20');
  const id = await openSession(officer, await createProgram(system, 'Bible study', [YOUTH]));

  for (const { id: personId, memberNumber } of [honorary, special]) {
    expect((await checkIn(officer, id, personId)).person.memberNumber).toBe(memberNumber);
  }

  const { expected, came } = await peopleAt(officer, id);
  expect([expected, came.sort()]).toEqual([[], ['Abel', 'Biruk']]);
  expect((await officer.get(`${SESSIONS}/${id}`)).body).toMatchObject({ late: 2, missing: 0 });
});

test('the Roster shows the Member Numbers', async ({ system }) => {
  const officer = await signInWith(system, { role: 'hr_officer' });
  const { memberNumber } = await registerMember(officer, YONAS, FIRST_SEMESTER);
  await register(officer, { ...YONAS, givenName: 'Zerihun' });
  const id = await createSession(officer, await createProgram(system, 'Bible study', [YOUTH]));

  const { items } = (await officer.get(`${SESSIONS}/${id}/people`)).body as SessionPeople;

  expect(items.map(({ person }) => person.memberNumber)).toEqual([memberNumber, null]);
});
