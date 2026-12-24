import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import amharicReport from '../../../../packages/shared/locales/am/attendanceReports.json' with { type: 'json' };
import amharicCalendar from '../../../../packages/shared/locales/am/calendar.json' with { type: 'json' };
import amharicReports from '../../../../packages/shared/locales/am/reports.json' with { type: 'json' };
import amharicSettings from '../../../../packages/shared/locales/am/settings.json' with { type: 'json' };
import { createProgram } from '../support/attendance.ts';
import { hold } from '../support/attendance-reports.ts';
import { auditEntries } from '../support/audit.ts';
import type { TestClient } from '../support/client.ts';
import { leave, record, signInAsHrHead } from '../support/decisions.ts';
import { PERMANENT_FORM, registerMember } from '../support/membership.ts';
import { bornOn, HANA, register, YONAS } from '../support/people.ts';
import { readCsv, readPages, readWorkbook, save, saved } from '../support/reports.ts';
import { INTERMEDIATES } from '../support/settings.ts';
import { startTestSystem, type TestSystem } from '../support/system.ts';
import { signInWith, YOUTH } from '../support/users.ts';

/** Tikimt 2019 E.C. */
const TIKIMT = { from: '2026-10-11', to: '2026-11-09' };

/**
 * Hana in Intermediates came on two of three Sundays of Tikimt, and Yonas in Youth, who was On Leave
 * from the second on, on the first. The Session of Hidar is not in the reports.
 */
let system: TestSystem;
let officer: TestClient;
let yonas: { id: string; memberNumber: string };
let lesson: string;
beforeAll(async () => {
  system = await startTestSystem({ now: '2026-10-11T04:00:00Z' });
  officer = await signInWith(system, { role: 'hr_officer' });
  const hana = await register(officer, bornOn(HANA, '2010-01-01'));
  yonas = await registerMember(officer, YONAS, PERMANENT_FORM);
  await record(await signInAsHrHead(system), yonas.id, leave('2026-10-18'));
  lesson = await createProgram(system, 'Bible study', [INTERMEDIATES, YOUTH]);
  await hold(system, officer, lesson, '2026-10-11', { present: [hana], late: [yonas.id] });
  await hold(system, officer, lesson, '2026-10-18', { present: [hana] });
  await hold(system, officer, lesson, '2026-10-25');
  await hold(system, officer, lesson, '2026-11-15', { present: [hana] });
  system.clock.set('2026-12-20T09:00:00Z');
  await system.runDailyJobs();
  officer = await signInWith(system, { role: 'hr_officer' });
});
afterAll(() => system.stop());

const NUMBERS = ['Present', 'Late', 'Excused', 'Absent', 'Rate in %', 'Came as a guest'];

test('the people as CSV and Excel', async () => {
  const { file, headers } = await saved(officer, 'attendance/people', { ...TIKIMT, format: 'csv' });
  expect(headers.get('content-disposition')).toBe(
    'attachment; filename="attendance-people-2026-11-09.csv"',
  );
  const headings = [
    ...['Name', 'Member Number', 'Section', 'Status', ...NUMBERS],
    ...['Absent in a row', 'Last came'],
  ];
  const number = yonas.memberNumber;
  expect(readCsv(file)).toEqual([
    headings,
    [
      'Hana Dawit Alemu',
      '',
      'Intermediates',
      '',
      '2',
      '0',
      '0',
      '1',
      '67',
      '0',
      '1',
      '8 Tikimt 2019 E.C.',
    ],
    [
      'Yonas Tesfaye Bekele',
      number,
      'Youth',
      'On Leave',
      '0',
      '1',
      '2',
      '0',
      '100',
      '0',
      '0',
      '1 Tikimt 2019 E.C.',
    ],
  ]);

  const xlsx = await saved(officer, 'attendance/people', {
    ...{ ...TIKIMT, format: 'xlsx' },
    ...{ programId: lesson, sectionId: INTERMEDIATES, missedInARow: 1 },
  });
  const [people, about] = await readWorkbook(xlsx.file);
  expect(people!.rows).toEqual([
    headings,
    ['Hana Dawit Alemu', null, 'Intermediates', null, 2, 0, 0, 1, 67, 0, 1, '8 Tikimt 2019 E.C.'],
  ]);
  expect(about!.rows).toEqual(
    expect.arrayContaining([
      ['Period', '1 Tikimt 2019 E.C. to 30 Tikimt 2019 E.C.'],
      ['Section', 'Intermediates'],
      ['Program', 'Bible study'],
      ['Absent in a row, at least', '1'],
      ['Number of people', 1],
    ]),
  );
  expect(about!.rows.find(([name]) => name === 'Rate in %')![1]).toContain('Excused is left out');
});

test('the Sessions and the summary', async () => {
  const csv = await saved(officer, 'attendance/sessions', { ...TIKIMT, format: 'csv' });
  expect(readCsv(csv.file)).toEqual([
    ['Start', 'Program', ...NUMBERS],
    ['15 Tikimt 2019 E.C., 09:00', 'Bible study', '0', '0', '1', '1', '0', '0'],
    ['8 Tikimt 2019 E.C., 09:00', 'Bible study', '1', '0', '1', '0', '100', '0'],
    ['1 Tikimt 2019 E.C., 09:00', 'Bible study', '1', '1', '0', '0', '100', '0'],
  ]);
  const xlsx = await saved(officer, 'attendance/summary', { ...TIKIMT, format: 'xlsx' });
  const [sheet, about] = await readWorkbook(xlsx.file);
  const total = ['Total', 2, 1, 2, 1, 75, 0];
  expect(sheet!.rows).toEqual(
    expect.arrayContaining([
      ['Section', ...NUMBERS],
      ['Children', 0, 0, 0, 0, null, 0],
      ['Intermediates', 2, 0, 0, 1, 67, 0],
      ['Youth', 0, 1, 2, 0, 100, 0],
      total,
      ['Program', ...NUMBERS],
      ['Bible study', 2, 1, 2, 1, 75, 0],
    ]),
  );
  expect(sheet!.rows.filter(([first]) => first === 'Total')).toEqual([total, total]);
  expect(about!.rows).toContainEqual(['Sessions', 3]);
  // A CSV file holds one table.
  expect((await save(officer, 'attendance/summary', { ...TIKIMT, format: 'csv' })).status).toBe(
    400,
  );
});

test('a period without a Session gives files that say so', async () => {
  const asked = { from: '2026-09-11', to: '2026-10-10' };
  for (const report of ['attendance/sessions', 'attendance/summary'] as const) {
    const { file } = await saved(officer, report, { ...asked, format: 'pdf' });
    expect((await readPages(file))[0], report).toContain('There was no closed Session');
  }
  const { file } = await saved(officer, 'attendance/people', { ...asked, format: 'pdf' });
  expect((await readPages(file))[0]).toContain('Nobody');
});

test('Tikimt 2019 for Intermediates in Amharic, as PDF and Excel', async () => {
  const browser = await signInWith(system, { role: 'section_head', sectionId: INTERMEDIATES });
  await browser.patch('/api/preferences', { language: 'am' });
  const section = amharicSettings.sections.intermediates;
  const month = amharicCalendar.ethiopian.months['2'];
  const words = [
    ...[amharicReports.names.attendance_people, amharicReport.numbers.present, section, month],
    ...['Hana Dawit Alemu', '2019'],
  ];

  const pdf = await saved(browser, 'attendance/people', { ...TIKIMT, format: 'pdf' });
  const [page] = await readPages(pdf.file);
  for (const word of words) expect(page).toContain(word);
  expect(page).not.toContain('Yonas');

  const xlsx = await saved(browser, 'attendance/people', { ...TIKIMT, format: 'xlsx' });
  const cells = (await readWorkbook(xlsx.file)).flatMap(({ rows }) => rows.flat()).join('\n');
  for (const word of words) expect(cells).toContain(word);
  expect(cells).not.toContain('Yonas');
});

test('dates are Gregorian for whoever prefers that', async () => {
  const browser = await signInWith(system, { role: 'hr_head' });
  await browser.patch('/api/preferences', { calendar: 'gregorian' });
  const { file } = await saved(browser, 'attendance/sessions', { ...TIKIMT, format: 'xlsx' });
  const [sheet, about] = await readWorkbook(file);
  expect(sheet!.rows[1]![0]).toBe('25 October 2026 G.C., 09:00');
  expect(about!.rows).toContainEqual(['Period', '11 October 2026 G.C. to 9 November 2026 G.C.']);
});

describe('the audit log', () => {
  test('has each file with its filters, but not how often someone was absent', async () => {
    const before = (await auditEntries(system, 'reports.exported')).length;
    const asked = { ...TIKIMT, programId: lesson, sectionId: YOUTH };
    await saved(officer, 'attendance/summary', { ...asked, format: 'pdf' });
    await saved(officer, 'attendance/sessions', { ...TIKIMT, format: 'csv' });
    await saved(officer, 'attendance/people', { ...TIKIMT, format: 'csv', missedInARow: 7 });
    await saved(officer, 'school/attendance', { year: 2019, format: 'xlsx' });

    const entries = (await auditEntries(system, 'reports.exported')).slice(before);
    const period = { from: TIKIMT.from, day: TIKIMT.to };
    expect(entries.map(({ details }) => details)).toEqual([
      {
        ...{ report: 'attendance_summary', format: 'pdf', ...period, rows: 2 },
        ...{ programId: lesson, sectionId: YOUTH },
      },
      { report: 'attendance_sessions', format: 'csv', ...period, rows: 3 },
      {
        ...{ report: 'attendance_people', format: 'csv', ...period },
        ...{ missedInARow: { sensitive: true }, rows: { sensitive: true } },
      },
      // The first three months of the year are over.
      { report: 'school_attendance', format: 'xlsx', day: '2026-12-20', year: 2019, rows: 3 },
    ]);
  });

  test('does not let an Auditor work out who was On Leave', async () => {
    // Of the two, only Hana came on 8 Tikimt. Nobody is Absent, so Yonas must have been Excused.
    const sunday = { from: '2026-10-18', to: '2026-10-18', format: 'csv' };
    await saved(officer, 'attendance/people', sunday);
    await saved(officer, 'attendance/people', { ...sunday, missedInARow: 1 });
    const auditor = await signInWith(system, { role: 'auditor' });
    const { items } = (await auditor.get('/api/audit-log/entries?action=reports.exported')).body;
    const rows = [];
    for (const { id } of items.slice(0, 2)) {
      rows.push((await auditor.get(`/api/audit-log/entries/${id}`)).body.details.rows);
    }
    expect(rows).toEqual([{ sensitive: true }, 2]);
  });

  test('has no entry for a refused file but the refusal', async () => {
    const auditor = await signInWith(system, { role: 'auditor' });
    const before = (await auditEntries(system, 'reports.exported')).length;
    for (const report of ['summary', 'sessions', 'people'] as const) {
      const { status } = await save(auditor, `attendance/${report}`, { ...TIKIMT, format: 'pdf' });
      expect(status).toBe(403);
    }
    expect((await auditEntries(system, 'reports.exported')).length).toBe(before);
    expect((await auditEntries(system)).at(-1)!.action).toBe('identity.access_refused');
  });
});
