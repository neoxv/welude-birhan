import type { Role } from '@wbssms/shared/identity';
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'vitest';
import { auditEntries } from '../support/audit.ts';
import type { TestClient } from '../support/client.ts';
import { record, signInAsHrHead, suspension } from '../support/decisions.ts';
import { CHILD_FORM, FIRST_SEMESTER, registerMember } from '../support/membership.ts';
import { bornOn, HANA, moveToSection, YONAS } from '../support/people.ts';
import {
  counts,
  inflated,
  listed,
  readCsv,
  type ReportPath,
  rowsOf,
  save,
  saved,
  summary,
  totals,
} from '../support/reports.ts';
import { ADULTS, JUNIORS } from '../support/settings.ts';
import { startTestSystem, type TestSystem } from '../support/system.ts';
import { CHILDREN, signInWith, YOUTH } from '../support/users.ts';

/**
 * Hana is a suspended Child in Children, and Abel one in Juniors who was in Children until the 23rd.
 * Yonas is a Candidate in Youth, and Tigist, the HR Head, a Learner in Adults. Today is the 24th.
 */
let system: TestSystem;
let officer: TestClient;
let hana: { id: string; memberNumber: string };
let abel: { id: string; memberNumber: string };
beforeAll(async () => {
  system = await startTestSystem();
  officer = await signInWith(system, { role: 'hr_officer' });
  const head = await signInAsHrHead(system);
  hana = await registerMember(officer, HANA, CHILD_FORM);
  abel = await registerMember(officer, { ...HANA, givenName: 'Abel' }, CHILD_FORM);
  const yonas = await registerMember(officer, bornOn(YONAS, '2003-01-01'), FIRST_SEMESTER);
  await officer.put(`/api/people/${yonas.id}/spiritual`, {
    details: { confessorName: 'Example Confessor' },
    version: 0,
  });
  system.clock.set('2026-12-24T09:00:00Z');
  await record(head, hana.id, suspension('2026-12-22', '2027-01-05'));
  await moveToSection(system, abel.id, JUNIORS, '2026-12-23');
});
afterAll(() => system.stop());

const names = (file: Uint8Array) =>
  readCsv(file)
    .slice(1)
    .map(([name]) => name!.split(' ')[0]);
const files: [ReportPath, object][] = [
  ['members/list', { format: 'csv' }],
  ['members/list', { format: 'pdf', withPersonalDetails: true }],
  ['members/summary', { format: 'xlsx' }],
  ['school/totals', { format: 'xlsx' }],
];

describe('each role', () => {
  // Two more HR Heads are registered: moveToSection makes one.
  const everyone = ['Abel', 'Hana', 'Tigist', 'Tigist', 'Yonas'];

  test.each(['records_officer', 'hr_officer', 'hr_head'] as const)(
    '%s reports on the whole school',
    async (role) => {
      const browser = await signInWith(system, { role });

      expect(await listed(browser)).toEqual(everyone);
      const counted = await summary(browser);
      expect(counts(counted.total)).toEqual([3, 0, 2]);
      expect(await totals(browser)).toEqual(counted);
      const { file } = await saved(browser, 'members/list', {
        format: 'csv',
        withPersonalDetails: true,
      });
      expect(names(file)).toEqual(everyone);
      expect(readCsv(file).every((row) => row.slice(5).every((cell) => cell !== ''))).toBe(true);
    },
  );

  test.each(files)('an Auditor asks for %s %j', async (report, asked) => {
    const auditor = await signInWith(system, { role: 'auditor' });
    const { status, body } = await save(auditor, report, asked);
    if (report === 'school/totals') {
      expect(status).toBe(200);
      const written = inflated(body);
      for (const name of ['Hana', 'Dawit', hana.memberNumber, '922']) {
        expect(written).not.toContain(name);
      }
    } else expect([status, body.code]).toEqual([403, 'app.no_access']);
  });

  test('an Auditor gets the totals of the school, and can ask nothing about a person', async () => {
    const auditor = await signInWith(system, { role: 'auditor' });

    const { byStatus, ...others } = await totals(auditor);
    expect(counts(others.total)).toEqual([3, 0, 2]);
    expect(rowsOf(byStatus)).toMatchObject({ suspended: [1, 0, 0] });
    expect(JSON.stringify(others)).not.toMatch(/givenName|memberNumber/);
    expect(counts((await totals(auditor, '2026-12-19')).total)).toEqual([0, 0, 0]);
    expect(await totals(auditor, '2026-12-25')).toEqual([400, 'reports.day_in_future']);

    // With a filter, one or none would say whether the Member with this number is suspended.
    for (const search of [{}, { text: hana.memberNumber, status: 'suspended' }]) {
      expect(await listed(auditor, { search })).toEqual([403, 'app.no_access']);
      expect(await summary(auditor, { search })).toEqual([403, 'app.no_access']);
      const file = await save(auditor, 'school/totals', { format: 'xlsx', search });
      expect(file.status).toBe(400);
    }
    for (const filter of [`text=${hana.memberNumber}`, 'status=suspended', `sectionId=${YOUTH}`]) {
      const { status } = await auditor.get(`/api/reports/school/totals?${filter}`);
      expect(status, filter).toBe(400);
    }
  });

  test('a Section Head gets the own people, and no totals of the school', async () => {
    const browser = await signInWith(system, { role: 'section_head', sectionId: CHILDREN });

    expect(await listed(browser)).toEqual(['Hana']);
    expect(await listed(browser, { search: { sectionId: YOUTH } })).toEqual([]);
    expect(counts((await summary(browser)).total)).toEqual([1, 0, 0]);
    expect(await totals(browser)).toEqual([403, 'app.no_access']);
    expect((await save(browser, 'school/totals', { format: 'pdf' })).status).toBe(403);
    const today = await saved(browser, 'members/list', {
      format: 'csv',
      withPersonalDetails: true,
    });
    expect(names(today.file)).toEqual(['Hana']);

    // Abel was there on the 22nd. His details are on record now, and he is in another Section now.
    const before = await saved(browser, 'members/list', {
      format: 'csv',
      withPersonalDetails: true,
      day: '2026-12-22',
    });
    const [, first, second] = readCsv(before.file);
    expect(first).toEqual([
      ...['Abel Dawit Alemu', abel.memberNumber, 'Children', 'Child', 'Active'],
      ...['', '', '', ''],
    ]);
    expect(second!.slice(5)).toEqual([
      ...['Female', '21 Meskerem 2009 E.C.', '10', '+251 92 200 0001'],
    ]);
  });

  test.each(['system_administrator', 'attendance_operator'] as Role[])(
    '%s gets no report',
    async (role) => {
      const browser = await signInWith(system, { role });
      for (const ask of [listed, summary, totals]) {
        expect(await ask(browser)).toEqual([403, 'app.no_access']);
      }
      for (const [report, asked] of files) {
        expect((await save(browser, report, asked)).status).toBe(403);
      }
    },
  );

  test('two roles give the people of one and the totals of the other', async () => {
    const browser = await signInWith(
      system,
      { role: 'section_head', sectionId: ADULTS },
      { role: 'auditor' },
      { role: 'system_administrator' },
    );
    expect(await listed(browser)).toEqual(['Tigist', 'Tigist']);
    expect(counts((await summary(browser)).total)).toEqual([0, 0, 2]);
    expect(counts((await totals(browser)).total)).toEqual([3, 0, 2]);
    expect(await listed(browser, { search: { text: 'hana' } })).toEqual([]);
  });

  test('a stranger is asked to sign in', async () => {
    expect((await save(system.client(), 'members/list', { format: 'csv' })).status).toBe(401);
  });
});

test('no file has what is not for a report', async () => {
  for (const format of ['csv', 'xlsx']) {
    const { file } = await saved(officer, 'members/list', { format, withPersonalDetails: true });
    const written = format === 'xlsx' ? inflated(file) : Buffer.from(file).toString();
    expect(written).toContain('Yonas');
    // A confessor, the reason and the reference of the suspension, and an id.
    for (const secret of ['Confessor', 'choir', 'MC/31', hana.id]) {
      expect(written).not.toContain(secret);
    }
  }
});

describe('the audit log', () => {
  let since: number;
  beforeEach(async () => {
    since = (await auditEntries(system)).length;
  });
  const logged = async () =>
    (await auditEntries(system))
      .slice(since)
      .filter(({ action }) => !action.startsWith('identity.'))
      .map(({ action, person_id, details }) => ({ action, person_id, details }));

  test('has the report, the filters and the number of rows of each file', async () => {
    await saved(officer, 'members/list', {
      format: 'csv',
      search: { sectionId: CHILDREN, kind: 'member', maxAge: 17 },
    });
    await saved(officer, 'members/summary', { format: 'pdf', day: '2026-12-21' });
    await saved(officer, 'school/totals', { format: 'xlsx' });

    const entries = await logged();
    expect(entries.map(({ action }) => action)).toEqual(Array(3).fill('reports.exported'));
    expect(entries.map(({ details }) => details)).toEqual([
      {
        ...{ report: 'member_list', format: 'csv', day: '2026-12-24', rows: 1 },
        ...{ sectionId: CHILDREN, kind: 'member', maxAge: 17 },
      },
      // 6 Categories, 6 Statuses, 5 Sections and 2 genders.
      { report: 'member_summary', format: 'pdf', day: '2026-12-21', rows: 19 },
      { report: 'school_totals', format: 'xlsx', day: '2026-12-24', rows: 19 },
    ]);
    expect((await auditEntries(system)).at(-1)).toHaveProperty('actor_username');
  });

  test('says that a text was searched for, but not which', async () => {
    for (const text of ['Hana', '0922 00 00 01', hana.memberNumber]) {
      await saved(officer, 'members/list', { format: 'csv', search: { text } });
    }
    const entries = await logged();
    expect(entries.map(({ details }) => details.searchedText)).toEqual([true, true, true]);
    expect(JSON.stringify(entries)).not.toMatch(/hana|922/i);
    expect(JSON.stringify(entries)).not.toContain(hana.memberNumber);
  });

  test('says that a filter by Category or Status was used, but not which', async () => {
    const search = { category: 'child', status: 'suspended', kind: 'member' };
    await saved(officer, 'members/list', { format: 'csv', search });
    await saved(officer, 'members/summary', { format: 'xlsx', search });

    const entries = await logged();
    const hidden = { sensitive: true };
    for (const { details } of entries) {
      expect(details).toMatchObject({
        ...{ category: hidden, status: hidden, kind: 'member' },
        // Otherwise it would tell how many people have what was looked for.
        rows: hidden,
      });
    }
    expect(entries).toHaveLength(2);
    expect(JSON.stringify(entries)).not.toMatch(/child|suspended/);

    const auditor = await signInWith(system, { role: 'auditor' });
    const { items } = (await auditor.get('/api/audit-log/entries?action=reports.exported')).body;
    const { body } = await auditor.get(`/api/audit-log/entries/${items[0].id}`);
    expect(body.details).toMatchObject({ category: hidden, status: hidden, rows: hidden });
  });

  test('has a view of each child, and of each guardian of one, whose details are given out', async () => {
    const search = { sectionId: CHILDREN };
    await saved(officer, 'members/list', { format: 'xlsx', search });
    expect(await logged()).toHaveLength(1);

    await saved(officer, 'members/list', { format: 'xlsx', search, withPersonalDetails: true });
    const [, view, exported, ...others] = await logged();
    expect(view).toMatchObject({ action: 'people.child_details_viewed', person_id: hana.id });
    expect(exported!.details).toMatchObject({ rows: 1, withPersonalDetails: true });
    expect(others).toEqual([]);
  });

  test('has no file for a refusal, but the refusal', async () => {
    const auditor = await signInWith(system, { role: 'auditor' });
    await save(auditor, 'members/list', { format: 'csv', search: { text: 'Hana' } });
    const entries = (await auditEntries(system)).slice(since);
    expect(entries.some(({ action }) => action === 'reports.exported')).toBe(false);
    expect(entries.at(-1)!.action).toBe('identity.access_refused');
    expect(JSON.stringify(entries)).not.toContain('Hana');
  });

  test('can be read by an Auditor', async () => {
    const auditor = await signInWith(system, { role: 'auditor' });
    await saved(officer, 'members/list', { format: 'csv', search: { sectionId: CHILDREN } });
    const { items } = (await auditor.get('/api/audit-log/entries?action=reports.exported')).body;
    const { body } = await auditor.get(`/api/audit-log/entries/${items[0].id}`);
    expect(body.names[CHILDREN]).toBe('Children');
  });
});
