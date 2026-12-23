import type { SessionPeople } from '@wbssms/shared/attendance';
import { expect } from 'vitest';
import type { TestClient } from '../support/client.ts';
import { checkIn, createProgram, createSession, openSession } from '../support/attendance.ts';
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
