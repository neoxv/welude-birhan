import { readFileSync } from 'node:fs';
import type { Role } from '@wbssms/shared/identity';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import {
  checkIn,
  closeSession,
  createProgram,
  createSession,
  enterLater,
  enterPerson,
  findByName,
  openSession,
} from './support/attendance.ts';
import type { TestClient, TestResponse } from './support/client.ts';
import { answerToCorrection } from './support/corrections.ts';
import { decide, leave, record, signInAsHrHead, suspension } from './support/decisions.ts';
import { checkOldDate } from './support/follow-up.ts';
import { comparisonOf, merge } from './support/merging.ts';
import { file, membershipOf, PERMANENT_FORM, registerMember } from './support/membership.ts';
import { answered, HANA, register, YONAS } from './support/people.ts';
import { check, peopleFile, tryToCommit, YONAS_ROW } from './support/spreadsheets.ts';
import { startTestSystem, type TestSystem } from './support/system.ts';
import { CHILDREN, signInWith, YOUTH } from './support/users.ts';

/**
 * The access table as the spec has it: every cell of it is a test here, which makes the requests that
 * the cell is about as somebody with that role. The table is read from the spec, so a row, a role or a
 * word in a cell that nobody has written a test for fails. `identity/access-table.test.ts` checks the
 * permissions by themselves, and the `access.test.ts` of each module the finer points.
 */
const spec = readFileSync(new URL('../../../docs/specs/version-1.md', import.meta.url), 'utf8');
const table = /\n\| \| Sys Admin[\s\S]*?\n\n/
  .exec(spec)![0]
  .trim()
  .split('\n')
  .map((line) => line.split('|').slice(1, -1))
  .map((cells) => cells.map((cell) => cell.trim()));
const [[, ...headings] = [], , ...rows] = table;

const roleOf: Record<string, Role> = {
  'Sys Admin': 'system_administrator',
  Records: 'records_officer',
  'HR Officer': 'hr_officer',
  'HR Head': 'hr_head',
  Attendance: 'attendance_operator',
  'Section Head': 'section_head',
  Auditor: 'auditor',
};

let system: TestSystem;
let officer: TestClient;
/** One person in the Section of the Section Head, and one in another. */
let inside: Place;
let outside: Place;
let users: Record<Role, TestClient>;

interface Place {
  sectionId: string;
  /** A Member who was suspended once, so there is a decision with its reason. */
  person: string;
  /** A Program for this Section only. */
  programId: string;
  /** Someone else for this Section. Each has names of their own. */
  newcomer: () => object;
}

let newcomers = 0;
const letters = (number: number) =>
  [...String(number)].map((digit) => 'abcdefghij'[Number(digit)]).join('');

beforeAll(async () => {
  system = await startTestSystem();
  officer = await signInWith(system, { role: 'hr_officer' });
  const head = await signInAsHrHead(system);
  const place = async (sectionId: string, like: object): Promise<Place> => {
    const newcomer = () => ({ ...like, fatherName: `Example${letters((newcomers += 1))}` });
    const { id } = await registerMember(
      officer,
      newcomer(),
      sectionId === CHILDREN ? { type: 'child' } : PERMANENT_FORM,
    );
    await record(head, id, suspension('2026-12-20', '2027-01-20'));
    return {
      ...{ sectionId, newcomer, person: id },
      programId: await createProgram(system, `Lesson ${sectionId}`, [sectionId]),
    };
  };
  inside = await place(CHILDREN, HANA);
  outside = await place(YOUTH, YONAS);
  users = {
    system_administrator: await signInWith(system, { role: 'system_administrator' }),
    records_officer: await signInWith(system, { role: 'records_officer' }),
    hr_officer: await signInWith(system, { role: 'hr_officer' }),
    hr_head: head,
    attendance_operator: await signInWith(system, { role: 'attendance_operator' }),
    section_head: await signInWith(system, { role: 'section_head', sectionId: CHILDREN }),
    auditor: await signInWith(system, { role: 'auditor' }),
  };
}, 60_000);
afterAll(() => system.stop());

/** Whether the answer gives what was asked for. Anything but that and the refusal is a mistake here. */
function isAllowed({ status, body }: TestResponse): boolean {
  if (status === 403 && body.code === 'app.no_access') return false;
  if (status >= 200 && status < 300) return true;
  throw new Error(`Neither allowed nor refused: ${status} ${JSON.stringify(body)}`);
}
const shows = (response: TestResponse, ...fields: string[]) => {
  if (!isAllowed(response)) return false;
  const shown = fields.filter((field) => field in response.body);
  // A part of a field group would be a leak or a loss.
  expect([[], fields]).toContainEqual(shown);
  return shown.length > 0;
};

/** What a cell is about, tried once in a Section. Answers whether the user may. */
type Attempt = (user: TestClient, place: Place) => Promise<boolean>;

const details = (person: string) => `/api/people/${person}/details`;
/** Changes details to what nobody has typed before, from the state in which they are. */
const change =
  (field: string): Attempt =>
  async (user, { person }) => {
    const { version } = (await officer.get(details(person))).body;
    const changes = { [field]: `Example${letters((newcomers += 1))}` };
    const reason = 'It was written down wrongly';
    return isAllowed(await user.patch(details(person), { version, reason, changes }));
  };

const seeBasics: Attempt = async (user, { person }) => {
  const profile = await user.get(`/api/people/${person}`);
  const { status, body } = await user.post('/api/people/search', { text: 'Example' });
  const isListed = status === 200 && body.items.some(({ id }: { id: string }) => id === person);
  const isShown = shows(profile, 'givenName', 'memberNumber', 'sectionId', 'category', 'status');
  expect(isListed).toBe(isShown);
  return isShown;
};
const seePersonal: Attempt = async (user, { person }) => {
  const isShown = shows(await user.get(`/api/people/${person}`), 'personal', 'contact', 'work');
  expect(isAllowed(await user.get(`/api/people/${person}/family`))).toBe(isShown);
  return isShown;
};
const spiritual = (person: string) => `/api/people/${person}/spiritual-details`;
const seeSpiritual: Attempt = async (user, { person }) =>
  isAllowed(await user.get(spiritual(person)));
const changeSpiritual: Attempt = async (user, { person }) => {
  const { version } = (await officer.get(spiritual(person))).body;
  const changes = { confessorFather: `Example${letters((newcomers += 1))}` };
  return isAllowed(
    await user.patch(spiritual(person), { version, reason: 'Another one', changes }),
  );
};
const registerSomeone: Attempt = async (user, { newcomer }) =>
  isAllowed(await user.post('/api/people', await answered(officer, newcomer())));
const fileForm: Attempt = async (user, { newcomer, sectionId }) => {
  const learner = await register(officer, newcomer());
  const form = sectionId === CHILDREN ? { type: 'child' } : PERMANENT_FORM;
  return isAllowed(await file(user, learner, form));
};
const joinRecords: Attempt = async (user, { newcomer }) => {
  const person = newcomer();
  const [kept, merged] = [await register(officer, person), await register(officer, person)];
  // Only whoever joins records gets the comparison, so the state comes from somebody who may.
  const { state } = await comparisonOf(users.records_officer, kept, merged);
  return isAllowed(await merge(user, { kept, merged }, { state }));
};
const tellApart: Attempt = async (user, { newcomer }) => {
  const person = newcomer();
  const [one, other] = [await register(officer, person), await register(officer, person)];
  return isAllowed(await user.post('/api/duplicate-pairs/not-duplicate', { one, other }));
};
const recordDecision: Attempt = async (user, { newcomer, sectionId }) => {
  const form = sectionId === CHILDREN ? { type: 'child' } : PERMANENT_FORM;
  const { id } = await registerMember(officer, newcomer(), form);
  return isAllowed(await decide(user, id, leave('2026-12-20', '2027-02-01')));
};
let paperIds = 0;
const correctMembership: Attempt = async (user, { person }) => {
  const correction = { kind: 'paper_id', oldPaperId: `X/${(paperIds += 1)}` };
  const [status, code] = await answerToCorrection(user, person, correction);
  const mayLook = await user.get(`/api/people/${person}/membership/corrections`);
  const isCorrected = isAllowed({ status, body: { code } } as TestResponse);
  expect(isAllowed(mayLook)).toBe(isCorrected);
  return isCorrected;
};
const checkDate: Attempt = async (user, { newcomer, sectionId }) => {
  const form = sectionId === CHILDREN ? { type: 'child' } : PERMANENT_FORM;
  const old = { ...form, filedOn: '2025-10-01' };
  const { id } = await registerMember(officer, newcomer(), old);
  const [{ id: formId }] = (await membershipOf(officer, id)).membership.forms;
  const list = await user.get('/api/follow-up/old-dates');
  const isListed =
    list.status === 200 && list.body.items.some((one: { id: string }) => one.id === id);
  const isChecked = isAllowed(await checkOldDate(user, formId));
  expect(isListed).toBe(isChecked);
  return isChecked;
};
const seeReasons: Attempt = async (user, { person }) => {
  const response = await user.get(`/api/people/${person}/timeline`);
  if (!isAllowed(response)) return false;
  const suspended = response.body.items.find(
    (item: { value: string }) => item.value === 'suspended',
  );
  const areShown = shows({ ...response, body: suspended }, 'decision', 'calledOff');
  if (areShown) {
    const { reason, decisionReference } = suspension('2026-12-20', '2027-01-20');
    expect(suspended.decision).toMatchObject({ reason, decisionReference });
  }
  return areShown;
};
const printCard: Attempt = async (user, { person }) => {
  const isPrinted = isAllowed(await user.post('/api/cards/print', { personIds: [person] }));
  expect(isAllowed(await user.get(`/api/people/${person}/card`))).toBe(isPrinted);
  return isPrinted;
};
const addProgram: Attempt = async (user, { sectionId }) => {
  const name = `Example ${letters((newcomers += 1))}`;
  return isAllowed(await user.post('/api/attendance/programs', { name, sectionIds: [sectionId] }));
};
let minutes = 0;
/** Sets up, opens, uses and closes a Session. */
const runSession: Attempt = async (user, { person, programId }) => {
  const time = `10:${String((minutes += 1)).padStart(2, '0')}`;
  const session = { programId, date: '2026-12-20', time, location: 'Main hall' };
  const created = await user.post('/api/attendance/sessions', session);
  const mayRun = isAllowed(created);
  const id = mayRun ? created.body.items[0].id : await createSession(officer, programId, { time });
  const path = `/api/attendance/sessions/${id}`;
  expect(isAllowed(await user.get(path))).toBe(mayRun);
  expect(isAllowed(await user.post(`${path}/open`))).toBe(mayRun);
  if (!mayRun) await officer.post(`${path}/open`);
  const here = await user.post(`${path}/check-ins`, { personId: person, reason: 'forgotten' });
  expect(isAllowed(here)).toBe(mayRun);
  expect(isAllowed(await user.post(`${path}/scans`, { text: 'NOTACARD' }))).toBe(mayRun);
  expect(isAllowed(await user.post(`${path}/close`))).toBe(mayRun);
  return mayRun;
};
const reportNames: Attempt = async (user, { person, sectionId }) => {
  const isListed = async (path: string, asked: object) => {
    for (let page = 1; ; page++) {
      const response = await user.post(path, { ...asked, page });
      if (!isAllowed(response)) return false;
      const { items } = response.body as { items: { id?: string; person?: { id: string } }[] };
      if (items.length === 0) return false;
      if (items.some((item) => (item.person?.id ?? item.id) === person)) return true;
    }
  };
  const isReported = await isListed('/api/reports/members/list', { search: { sectionId } });
  const period = { from: '2026-12-01', to: '2026-12-20' };
  expect(await isListed('/api/reports/attendance/people', period)).toBe(isReported);
  return isReported;
};

type Reach = 'everywhere' | 'own Section' | 'nowhere';
async function expectReach(user: TestClient, attempt: Attempt, reach: Reach): Promise<void> {
  expect({
    inside: await attempt(user, inside),
    outside: await attempt(user, outside),
  }).toEqual({ inside: reach !== 'nowhere', outside: reach === 'everywhere' });
}
/** What a word in a cell means: how far the user gets with each attempt of the row. */
const reaches =
  (...expected: [Attempt, Reach][]) =>
  async (user: TestClient) => {
    for (const [attempt, reach] of expected) await expectReach(user, attempt, reach);
  };

const upload = async (user: TestClient) =>
  isAllowed(await user.upload('/api/import/batches', peopleFile(YONAS_ROW)));
const commit = async (user: TestClient) => {
  const row = { ...YONAS_ROW, fatherName: `Example${letters((newcomers += 1))}` };
  const { id } = await check(officer, peopleFile(row));
  return isAllowed(await tryToCommit(user, id, [2]));
};
const imports = (mayUpload: boolean, mayCommit: boolean) => async (user: TestClient) => {
  expect([await upload(user), await commit(user)]).toEqual([mayUpload, mayCommit]);
};
const recordLeaving: Attempt = async (user, { newcomer }) =>
  isAllowed(
    await user.post(`/api/people/${await register(officer, newcomer())}/departures`, {
      ...{ kind: 'left', startsOn: '2026-12-20', reason: 'Moved away' },
    }),
  );
const enterPast: Attempt = async (user, { person, programId }) => {
  // Attendance could be taken until 12 hours after it began, so until a minute after now.
  const time = `00:${String((minutes += 1)).padStart(2, '0')}`;
  const id = await createSession(officer, programId, { time });
  system.clock.advance({ minutes: 60 });
  try {
    const mayBegin = isAllowed(await enterLater(user, id));
    if (!mayBegin) await enterLater(officer, id);
    expect(isAllowed(await enterPerson(user, id, person))).toBe(mayBegin);
    return mayBegin;
  } finally {
    system.clock.advance({ minutes: -60 });
  }
};
const saveNames = async (user: TestClient) =>
  isAllowed(await user.post('/api/reports/members/list/file', { format: 'csv' }));
const saveTotals = async (user: TestClient) => {
  const isAdmitted = isAllowed(await user.get('/api/reports/school/totals'));
  const saved = await user.post('/api/reports/school/totals/file', { format: 'xlsx' });
  expect(isAllowed(saved)).toBe(isAdmitted);
  return isAdmitted;
};
const reports =
  (names: Reach, savesNames: boolean, totals: boolean) => async (user: TestClient) => {
    await expectReach(user, reportNames, names);
    expect([await saveNames(user), await saveTotals(user)]).toEqual([savesNames, totals]);
  };
const administers = (may: boolean, history: boolean) => async (user: TestClient) => {
  const account = {
    username: `example-${crypto.randomUUID().slice(0, 8)}`,
    password: 'made-up-passphrase',
  };
  expect({
    users: isAllowed(await user.get('/api/users')),
    addsUsers: isAllowed(await user.post('/api/users', account)),
    settings: isAllowed(await user.get('/api/settings/thresholds')),
    changesSettings: isAllowed(
      await user.patch('/api/settings/thresholds', { lateGraceMinutes: 15 }),
    ),
    organization: isAllowed(await user.get('/api/organization/units')),
    history: isAllowed(await user.get('/api/settings/history')),
  }).toEqual({
    ...{ users: may, addsUsers: may, settings: may, changesSettings: may, organization: may },
    history,
  });
};
const readsLog = (may: boolean) => async (user: TestClient) => {
  expect(isAllowed(await user.get('/api/audit-log/entries'))).toBe(may);
};

/** At the door, an operator meets people by name, number and Section, and only while it is open. */
async function meetsPeopleAtTheDoor(user: TestClient): Promise<void> {
  await reaches([seeBasics, 'nowhere'], [change('grandfatherName'), 'nowhere'])(user);
  const time = `09:${String((minutes += 1)).padStart(2, '0')}`;
  const closed = await createSession(officer, inside.programId, { time });
  expect((await findByName(user, closed, 'Hana')).status).toBe(409);
  const open = await openSession(officer, inside.programId, { time: `08:${time.slice(3)}` });
  const { status, body } = await findByName(user, open, 'Hana');
  expect(status).toBe(200);
  expect(body.items.length).toBeGreaterThan(0);
  for (const found of body.items) {
    expect(Object.keys(found).sort()).toEqual([
      ...['fatherName', 'givenName', 'grandfatherName', 'id', 'memberNumber', 'sectionId'],
    ]);
  }
  await checkIn(user, open, inside.person);
  await closeSession(user, open);
  expect((await findByName(user, open, 'Hana')).status).toBe(409);
}

/** Every row of the table, with what each word in its cells means. */
const meanings: Record<string, Record<string, (user: TestClient) => Promise<void>>> = {
  'Basic details': {
    View: reaches([seeBasics, 'everywhere'], [change('grandfatherName'), 'nowhere']),
    Edit: reaches([seeBasics, 'everywhere'], [change('grandfatherName'), 'everywhere']),
    'View, Section': reaches([seeBasics, 'own Section'], [change('grandfatherName'), 'nowhere']),
    'During Session': meetsPeopleAtTheDoor,
    '–': reaches([seeBasics, 'nowhere'], [change('grandfatherName'), 'nowhere']),
  },
  'Contact, family, education, work': {
    View: reaches([seePersonal, 'everywhere'], [change('subCity'), 'nowhere']),
    Edit: reaches([seePersonal, 'everywhere'], [change('subCity'), 'everywhere']),
    'View, Section': reaches([seePersonal, 'own Section'], [change('subCity'), 'nowhere']),
    '–': reaches([seePersonal, 'nowhere'], [change('subCity'), 'nowhere']),
  },
  'Spiritual details': {
    View: reaches([seeSpiritual, 'everywhere'], [changeSpiritual, 'nowhere']),
    Edit: reaches([seeSpiritual, 'everywhere'], [changeSpiritual, 'everywhere']),
    '–': reaches([seeSpiritual, 'nowhere'], [changeSpiritual, 'nowhere']),
  },
  'Register and file Forms': {
    Yes: reaches([registerSomeone, 'everywhere'], [fileForm, 'everywhere']),
    '–': reaches([registerSomeone, 'nowhere'], [fileForm, 'nowhere']),
  },
  'Resolve and merge duplicates': {
    Yes: reaches([tellApart, 'everywhere'], [joinRecords, 'everywhere']),
    '–': reaches([tellApart, 'nowhere'], [joinRecords, 'nowhere']),
  },
  Import: {
    'Upload, commit': imports(true, true),
    Upload: imports(true, false),
    '–': imports(false, false),
  },
  'Record decisions': {
    Yes: reaches([recordDecision, 'everywhere']),
    '–': reaches([recordDecision, 'nowhere']),
  },
  'Correct a Membership': {
    Yes: reaches([correctMembership, 'everywhere']),
    '–': reaches([correctMembership, 'nowhere']),
  },
  'Check old dates of Forms': {
    Yes: reaches([checkDate, 'everywhere']),
    '–': reaches([checkDate, 'nowhere']),
  },
  'Record that Learners leave': {
    Yes: reaches([recordLeaving, 'everywhere']),
    '–': reaches([recordLeaving, 'nowhere']),
  },
  'Reasons and references of decisions': {
    View: reaches([seeReasons, 'everywhere']),
    '–': reaches([seeReasons, 'nowhere']),
  },
  Cards: {
    Yes: reaches([printCard, 'everywhere']),
    '–': reaches([printCard, 'nowhere']),
  },
  Programs: {
    Yes: reaches([addProgram, 'everywhere']),
    '–': reaches([addProgram, 'nowhere']),
  },
  'Sessions and check-in': {
    Yes: reaches([runSession, 'everywhere']),
    Section: reaches([runSession, 'own Section']),
    '–': reaches([runSession, 'nowhere']),
  },
  'Enter past attendance': {
    Yes: reaches([enterPast, 'everywhere']),
    '–': reaches([enterPast, 'nowhere']),
  },
  'Reports and export': {
    Yes: reports('everywhere', true, true),
    Section: reports('own Section', true, false),
    'Totals only': reports('nowhere', false, true),
    '–': reports('nowhere', false, false),
  },
  'Audit log': { View: readsLog(true), '–': readsLog(false) },
  'Users and settings': {
    Yes: administers(true, true),
    'Setting history': administers(false, true),
    '–': administers(false, false),
  },
};

test('the table in the spec has the roles and rows that are tested here', () => {
  expect(headings.map((heading) => roleOf[heading])).toEqual(Object.values(roleOf));
  expect(rows.map(([name]) => name)).toEqual(Object.keys(meanings));
  for (const row of rows) expect(row, row[0]).toHaveLength(1 + headings.length);
});

const cells = rows.flatMap(([row = '', ...words]) =>
  words.map((cell, column) => ({ row, heading: headings[column] ?? '', cell })),
);
describe.each(rows.map(([row]) => row!))('%s', (name) => {
  test.each(cells.filter(({ row }) => row === name))(
    '$heading: $cell',
    async ({ heading, cell }) => {
      const isAsMeant = meanings[name]?.[cell];
      if (!isAsMeant) throw new Error(`Nobody has said here what "${cell}" means for ${name}`);
      await isAsMeant(users[roleOf[heading]!]);
    },
  );
});
