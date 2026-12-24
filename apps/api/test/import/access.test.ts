import type { Role } from '@wbssms/shared/identity';
import { afterAll, beforeAll, expect, test } from 'vitest';
import { auditEntries } from '../support/audit.ts';
import type { TestClient } from '../support/client.ts';
import { check, HANA_ROW, peopleFile, tryToCommit, YONAS_ROW } from '../support/spreadsheets.ts';
import { startTestSystem, type TestSystem } from '../support/system.ts';
import { CHILDREN, signInWith } from '../support/users.ts';

/** Who may import, and what is logged. Files and rows have everything about many people. */

let system: TestSystem;
let batchId: string;
const FILE = peopleFile(HANA_ROW, { ...YONAS_ROW, phone: '0911 77' });
beforeAll(async () => {
  system = await startTestSystem();
  const officer = await signInWith(system, { role: 'records_officer' });
  batchId = (await check(officer, FILE)).id;
});
afterAll(() => system.stop());

/** Every route. */
async function tryAll(browser: TestClient) {
  const answers = [
    await browser.get('/api/import/template'),
    await browser.upload('/api/import/batches', FILE),
    await browser.get('/api/import/batches'),
    await browser.get(`/api/import/batches/${batchId}`),
    await browser.get(`/api/import/batches/${batchId}/rows`),
    await browser.get(`/api/import/batches/${batchId}/file`),
    await browser.get(`/api/import/batches/${batchId}/rows/2/comparison`),
  ];
  return answers.map(({ status }) => status);
}
const ALLOWED = [200, 201, 200, 200, 200, 200, 200];

test.each<{ role: Role; allowed: boolean }>([
  { role: 'system_administrator', allowed: false },
  { role: 'records_officer', allowed: true },
  { role: 'hr_officer', allowed: true },
  { role: 'hr_head', allowed: false },
  { role: 'attendance_operator', allowed: false },
  { role: 'section_head', allowed: false },
  { role: 'auditor', allowed: false },
])('$role', async ({ role, allowed }) => {
  const browser = await signInWith(system, {
    role,
    ...(role === 'section_head' && { sectionId: CHILDREN }),
  });

  expect(await tryAll(browser)).toEqual(allowed ? ALLOWED : Array(ALLOWED.length).fill(403));
});

test.each<Role>(['records_officer', 'hr_officer'])(
  '%s of one Section cannot import, for a file has people of all Sections',
  async (role) => {
    const browser = await signInWith(system, { role, sectionId: CHILDREN });
    expect(await tryAll(browser)).toEqual(Array(ALLOWED.length).fill(403));
  },
);

/** What decides who enters the register. The row that is asked for has errors, so nothing changes. */
async function tryToDecide(browser: TestClient) {
  const answers = [
    await browser.put(`/api/import/batches/${batchId}/rows/3/decision`, {
      ...{ leaveOut: true, answers: [] },
    }),
    await tryToCommit(browser, batchId, [3]),
  ];
  return answers.map(({ status }) => status);
}

test.each<Role>([
  'system_administrator',
  'hr_officer',
  'hr_head',
  'attendance_operator',
  'section_head',
  'auditor',
])('%s decides nothing and commits nothing', async (role) => {
  const browser = await signInWith(system, {
    role,
    ...(role === 'section_head' && { sectionId: CHILDREN }),
  });
  expect(await tryToDecide(browser)).toEqual([403, 403]);
});

test('a Records Officer decides and commits, unless they are limited to a Section', async () => {
  const officer = await signInWith(system, { role: 'records_officer' });
  expect(await tryToDecide(officer)).toEqual([409, 201]);
  const limited = await signInWith(system, { role: 'records_officer', sectionId: CHILDREN });
  expect(await tryToDecide(limited)).toEqual([403, 403]);
});

test.each<{ role: Role; status: number }>([
  { role: 'system_administrator', status: 403 },
  { role: 'records_officer', status: 200 },
  { role: 'hr_officer', status: 200 },
  { role: 'hr_head', status: 403 },
  { role: 'attendance_operator', status: 403 },
  { role: 'section_head', status: 403 },
  { role: 'auditor', status: 200 },
])('$role asks where a person came from: $status', async ({ role, status }) => {
  const browser = await signInWith(system, {
    role,
    ...(role === 'section_head' && { sectionId: CHILDREN }),
  });
  const answer = await browser.get(`/api/import/origins/${crypto.randomUUID()}`);
  expect(answer.status).toBe(status);
});

test('nobody who has not signed in gets anywhere', async () => {
  expect(await tryAll(system.client())).toEqual(Array(ALLOWED.length).fill(401));
  expect(await tryToDecide(system.client())).toEqual([401, 401]);
});

test('a file that is refused for who sends it is not even read', async () => {
  const auditor = await signInWith(system, { role: 'auditor' });
  const { status } = await auditor.upload('/api/import/batches', new Uint8Array(6_000_000));
  expect(status).toBe(403);
});

test('the file is given back as it was, under a name that says nothing', async () => {
  const officer = await signInWith(system, { role: 'hr_officer' });

  const { body, headers } = await officer.get(`/api/import/batches/${batchId}/file`);

  expect(Buffer.from(body).equals(Buffer.from(FILE))).toBe(true);
  expect(headers.get('content-disposition')).toBe('attachment; filename="imported-file.xlsx"');
});

test('uploads and views are logged, without anything from the file', async () => {
  const officer = await signInWith(system, { role: 'records_officer' });
  const { id } = await check(officer, FILE);
  await officer.get(`/api/import/batches/${id}/rows`);
  await officer.get(`/api/import/batches/${id}/file`);

  const entries = (await auditEntries(system)).filter(({ record_id }) => record_id === id);
  expect(entries.map(({ action, record_type, details }) => [action, record_type, details])).toEqual(
    [
      ['import.file_checked', 'import.batch', { rows: 2 }],
      ['import.rows_viewed', 'import.batch', {}],
      ['import.file_downloaded', 'import.batch', {}],
    ],
  );
  const log = JSON.stringify(await auditEntries(system));
  for (const value of ['Hana', 'Alemu', 'Yonas', '0911 77', '933000001', 'people.xlsx']) {
    expect(log).not.toContain(value);
  }
});

test('the list says who uploaded a file, when and under which name', async () => {
  system.clock.advance({ days: 1 });
  const officer = await signInWith(system, { role: 'records_officer' });
  const { username } = (await officer.get('/api/session')).body.user;
  const upload = async (name: string) =>
    (await officer.upload('/api/import/batches', FILE, name)).body;
  const { id } = await upload('C:\\Users\\desk\\Section A (2).xlsx');

  const [latest] = (await officer.get('/api/import/batches')).body.items;

  expect(latest).toEqual({
    id,
    fileName: 'Section A (2).xlsx',
    uploadedAt: '2026-12-21T09:00:00.000Z',
    uploadedBy: username,
    counts: { rows: 2, error: 1, duplicate: 0, ready: 1, leftOut: 0, committed: 0 },
    commits: [],
    exampleRows: [],
    absentColumns: [],
  });
});

test('there is no import with an unknown id', async () => {
  const officer = await signInWith(system, { role: 'records_officer' });
  for (const path of ['', '/rows', '/file']) {
    const { status, body } = await officer.get(`/api/import/batches/${crypto.randomUUID()}${path}`);
    expect([status, body.code]).toEqual([404, 'import.batch_not_found']);
  }
});
