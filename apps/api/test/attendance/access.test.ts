import type { Program, Session, SessionPeople } from '@wbssms/shared/attendance';
import type { Role } from '@wbssms/shared/identity';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import {
  checkIn,
  closeSession,
  createProgram,
  createSession,
  findByName,
  openSession,
  THIS_MORNING,
} from '../support/attendance.ts';
import { auditEntries } from '../support/audit.ts';
import { codesOf } from '../support/cards.ts';
import type { TestClient } from '../support/client.ts';
import { HANA, moveToSection, register, YONAS } from '../support/people.ts';
import { JUNIORS } from '../support/settings.ts';
import { startTestSystem, type TestSystem } from '../support/system.ts';
import { test as testAlone } from '../support/test.ts';
import { CHILDREN, signInWith, YOUTH } from '../support/users.ts';

/** What each role reaches on the routes of attendance. */

const PROGRAMS = '/api/attendance/programs';
const SESSIONS = '/api/attendance/sessions';
const refused = [403, 'app.no_access'];
const answer = ({ status, body }: { status: number; body: { code?: string } }) => [
  status,
  body.code,
];

let system: TestSystem;
let hana: string;
let yonas: string;
let yonasCard: string;
/** An open Session of each: an open Program, one for Youth, one for Children and one for both. */
let open: Record<'liturgy' | 'youth' | 'children' | 'both', string>;
let programs: Record<keyof typeof open, string>;
beforeAll(async () => {
  system = await startTestSystem();
  const officer = await signInWith(system, { role: 'hr_officer' });
  hana = await register(officer, HANA);
  yonas = await register(officer, YONAS);
  [yonasCard = ''] = await codesOf(officer, yonas);
  programs = {
    liturgy: await createProgram(system, 'Sunday liturgy'),
    youth: await createProgram(system, 'Bible study', [YOUTH]),
    children: await createProgram(system, 'Stories', [CHILDREN]),
    both: await createProgram(system, 'Feast', [CHILDREN, YOUTH]),
  };
  open = {
    liturgy: await openSession(officer, programs.liturgy),
    youth: await openSession(officer, programs.youth),
    children: await openSession(officer, programs.children),
    both: await openSession(officer, programs.both),
  };
});
afterAll(() => system.stop());

const signInAs = (role: Role, sectionId?: string) =>
  signInWith(system, { role, ...(sectionId && { sectionId }) });

let created = 0;
/** Everything that someone who runs a Session asks for. */
const running = (browser: TestClient, sessionId: string, programId: string, personId: string) => ({
  shows: () => browser.get(`${SESSIONS}/${sessionId}`),
  people: () => browser.get(`${SESSIONS}/${sessionId}/people`),
  search: () => browser.post(`${SESSIONS}/${sessionId}/name-search`, { name: 'yo' }),
  checksIn: () =>
    browser.post(`${SESSIONS}/${sessionId}/check-ins`, { personId, reason: 'forgotten' }),
  scans: () => browser.post(`${SESSIONS}/${sessionId}/scans`, { text: yonasCard }),
  opens: () => browser.post(`${SESSIONS}/${sessionId}/open`),
  creates: () =>
    browser.post(SESSIONS, {
      ...THIS_MORNING,
      programId,
      date: '2027-01-10',
      time: `10:${10 + (created += 1)}`,
    }),
});

const programNames = async (browser: TestClient) =>
  ((await browser.get(PROGRAMS)).body.items as Program[]).map(({ name }) => name);
const sessionIds = async (browser: TestClient) =>
  ((await browser.get(`${SESSIONS}?from=2026-12-20&to=2026-12-20`)).body.items as Session[]).map(
    ({ id }) => id,
  );
const peopleAt = async (browser: TestClient, sessionId: string) => {
  const { items, withheld } = (await browser.get(`${SESSIONS}/${sessionId}/people`))
    .body as SessionPeople;
  return { names: items.map(({ person }) => person.givenName), withheld };
};

test.each([
  { role: 'hr_officer' as const, managesPrograms: true },
  { role: 'attendance_operator' as const, managesPrograms: false },
])('$role runs every Session', async ({ role, managesPrograms }) => {
  const browser = await signInAs(role);

  for (const [name, sessionId] of Object.entries(open)) {
    const actions = running(browser, sessionId, programs[name as keyof typeof programs], yonas);
    for (const action of ['shows', 'people', 'search', 'checksIn', 'scans'] as const) {
      expect([name, action, (await actions[action]()).status]).toEqual([name, action, 200]);
    }
    expect((await actions.opens()).status).toBe(409);
    expect((await actions.creates()).status).toBe(201);
  }
  expect(await programNames(browser)).toEqual(
    expect.arrayContaining(['Bible study', 'Feast', 'Stories', 'Sunday liturgy']),
  );
  expect((await sessionIds(browser)).sort()).toEqual(Object.values(open).sort());

  const program = await browser.post(PROGRAMS, { name: `Of ${role}`, sectionIds: null });
  expect(program.status).toBe(managesPrograms ? 201 : 403);
});

test.each(['system_administrator', 'records_officer', 'hr_head', 'auditor'] as const)(
  '%s reaches nothing',
  async (role) => {
    const browser = await signInAs(role);

    for (const action of Object.values(running(browser, open.youth, programs.youth, yonas))) {
      expect(answer(await action())).toEqual(refused);
    }
    expect(answer(await browser.get(`${SESSIONS}?from=2026-12-20&to=2026-12-20`))).toEqual(refused);
    expect(answer(await browser.get(PROGRAMS))).toEqual(refused);
    expect(answer(await browser.post(PROGRAMS, { name: 'Choir', sectionIds: null }))).toEqual(
      refused,
    );
  },
);

test('someone who is not signed in reaches nothing', async () => {
  const nobody = system.client();

  for (const action of Object.values(running(nobody, open.youth, programs.youth, yonas))) {
    expect((await action()).status).toBe(401);
  }
  expect((await nobody.get(PROGRAMS)).status).toBe(401);
});

describe('a Section Head', () => {
  test('runs the Sessions of the own Section', async () => {
    const head = await signInAs('section_head', YOUTH);
    const actions = running(head, open.youth, programs.youth, yonas);

    for (const action of ['shows', 'people', 'search', 'checksIn', 'scans'] as const) {
      expect([action, (await actions[action]()).status]).toEqual([action, 200]);
    }
    expect(await programNames(head)).toEqual(['Bible study']);
    expect(await sessionIds(head)).toEqual([open.youth]);
    const own = await createSession(head, programs.youth, { time: '10:00' });
    expect((await head.post(`${SESSIONS}/${own}/open`)).status).toBe(200);
    expect(answer(await head.post(PROGRAMS, { name: 'Choir', sectionIds: [YOUTH] }))).toEqual(
      refused,
    );
  });

  test.each(['liturgy', 'children', 'both'] as const)(
    'is refused the Session of another Program: %s',
    async (name) => {
      const head = await signInAs('section_head', YOUTH);

      const actions = Object.values(running(head, open[name], programs[name], yonas));
      for (const action of actions) expect(answer(await action())).toEqual(refused);

      expect(
        (await auditEntries(system, 'identity.access_refused')).at(-actions.length),
      ).toMatchObject({
        details: { path: '/api/attendance/sessions/:id', needed: ['sessions.run'] },
      });
    },
  );

  test('of two Sections runs the Session that is for both', async () => {
    const head = await signInWith(
      system,
      { role: 'section_head', sectionId: YOUTH },
      { role: 'section_head', sectionId: CHILDREN },
    );

    expect((await head.get(`${SESSIONS}/${open.both}`)).status).toBe(200);
    expect((await head.get(`${SESSIONS}/${open.liturgy}`)).status).toBe(403);
    expect(await programNames(head)).toEqual(['Bible study', 'Feast', 'Stories']);
  });

  test('cannot find out which other Sessions, Programs and people exist', async () => {
    const head = await signInAs('section_head', YOUTH);
    const unknown = crypto.randomUUID();
    const elsewhere = running(head, open.children, programs.children, yonas);
    const nowhere = running(head, unknown, unknown, yonas);

    for (const action of Object.keys(elsewhere) as (keyof typeof elsewhere)[]) {
      const [exists, not] = [await elsewhere[action](), await nowhere[action]()];
      expect([action, not.status, not.body]).toEqual([action, exists.status, exists.body]);
    }
    const [exists, not] = [
      await running(head, open.youth, programs.youth, hana).checksIn(),
      await running(head, open.youth, programs.youth, unknown).checksIn(),
    ];
    expect(answer(exists)).toEqual(refused);
    expect([not.status, not.body]).toEqual([exists.status, exists.body]);
  });

  test('does not meet people of another Section, even at the own Session', async () => {
    const officer = await signInAs('hr_officer');
    const id = await openSession(officer, programs.youth, { time: '12:00' });
    await checkIn(officer, id, hana);
    const head = await signInAs('section_head', YOUTH);

    expect(await peopleAt(officer, id)).toEqual({ names: ['Yonas', 'Hana'], withheld: 0 });
    expect(await peopleAt(head, id)).toEqual({ names: ['Yonas'], withheld: 1 });
    // The count is the same for everyone.
    expect((await head.get(`${SESSIONS}/${id}`)).body).toMatchObject({ present: 1, missing: 1 });
    expect((await findByName(head, id, 'hana')).body.items).toEqual([]);
    const attempt = await head.post(`${SESSIONS}/${id}/check-ins`, {
      personId: hana,
      reason: 'lost',
    });
    expect(answer(attempt)).toEqual(refused);
    expect((await auditEntries(system, 'identity.access_refused')).at(-1)?.person_id).toBe(hana);
  });
});

test('an Attendance Operator sees names only while the Session is open', async () => {
  const operator = await signInAs('attendance_operator');
  const officer = await signInAs('hr_officer');
  const id = await createSession(operator, programs.youth, { time: '13:00' });

  expect(await peopleAt(operator, id)).toEqual({ names: [], withheld: 1 });
  expect((await operator.get(`${SESSIONS}/${id}`)).body.missing).toBe(1);
  await operator.post(`${SESSIONS}/${id}/open`);
  expect(await peopleAt(operator, id)).toEqual({ names: ['Yonas'], withheld: 0 });
  await checkIn(operator, id, yonas);
  await closeSession(system, id);
  expect(await peopleAt(operator, id)).toEqual({ names: [], withheld: 1 });
  expect((await operator.get(`${SESSIONS}/${id}`)).body).toMatchObject({ present: 1, missing: 0 });

  // Someone who may see basic details anyway still does.
  expect(await peopleAt(officer, id)).toEqual({ names: ['Yonas'], withheld: 0 });
  expect((await operator.get('/api/people')).status).toBe(403);
});

testAlone(
  'the Section on the day of the Session decides whom a Section Head meets',
  async ({ system }) => {
    const officer = await signInWith(system, { role: 'hr_officer' });
    const child = await register(officer, HANA);
    system.clock.set('2026-12-20T19:00:00Z');
    const programId = await createProgram(system, 'Vigil', [CHILDREN]);
    const id = await openSession(officer, programId, { time: '22:00' });
    await moveToSection(system, child, JUNIORS, '2026-12-21');
    // The Session goes on into the next day.
    system.clock.set('2026-12-20T23:00:00Z');
    const head = await signInWith(system, { role: 'section_head', sectionId: CHILDREN });

    expect(await peopleAt(head, id)).toEqual({ names: ['Hana'], withheld: 0 });
    const { items } = (await findByName(head, id, 'hana')).body;
    expect(items).toMatchObject([{ id: child, sectionId: CHILDREN }]);
    expect((await checkIn(head, id, child)).record.status).toBe('late');
  },
);
