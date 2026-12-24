import {
  type Attendance,
  type AttendanceHistory,
  attendanceRate,
  type AttendanceSummary,
  type PeopleAttendanceList,
  type SessionAttendanceList,
} from '@wbssms/shared/attendance-reports';
import { checkIn, closeSession, openSession } from './attendance.ts';
import type { TestClient } from './client.ts';
import type { TestSystem } from './system.ts';

/** The whole of December 2026 and January 2027 by the Gregorian calendar, up to a Sunday. */
export const PERIOD = { from: '2026-12-01', to: '2027-01-31' };

interface Came {
  present?: string[];
  late?: string[];
}

/** Holds a Session at 09:00 on a day, at which these people come, closes it and gives its id. */
export async function hold(
  system: TestSystem,
  operator: TestClient,
  programId: string,
  date: string,
  { present = [], late = [] }: Came = {},
): Promise<string> {
  system.clock.set(`${date}T05:30:00Z`);
  const id = await openSession(operator, programId, { date });
  for (const personId of present) await checkIn(operator, id, personId);
  system.clock.set(`${date}T06:30:00Z`);
  for (const personId of late) await checkIn(operator, id, personId);
  await closeSession(operator, id);
  return id;
}

async function answer(request: ReturnType<TestClient['post']>) {
  const { status, body } = await request;
  if (status !== 200) throw new Error(`Not reported: ${status} ${JSON.stringify(body)}`);
  return body;
}

export const summaryOf = (browser: TestClient, asked: object = {}): Promise<AttendanceSummary> =>
  answer(browser.post('/api/reports/attendance/summary', { ...PERIOD, ...asked }));
export const sessionsOf = (
  browser: TestClient,
  asked: object = {},
): Promise<SessionAttendanceList> =>
  answer(browser.post('/api/reports/attendance/sessions', { ...PERIOD, ...asked }));
export const peopleOf = (browser: TestClient, asked: object = {}): Promise<PeopleAttendanceList> =>
  answer(browser.post('/api/reports/attendance/people', { ...PERIOD, ...asked }));
export const historyOf = (
  browser: TestClient,
  personId: string,
  { from, to, page = 1 }: { from?: string; to?: string; page?: number } = {},
): Promise<AttendanceHistory> =>
  answer(
    browser.get(
      `/api/attendance/people/${personId}?from=${from ?? PERIOD.from}&to=${to ?? PERIOD.to}&page=${page}`,
    ),
  );

/** `[present, late, excused, absent, visits]` */
export const numbers = ({ present, late, excused, absent, visits }: Attendance) => [
  ...[present, late, excused, absent, visits],
];

/** The people of a report by given name: their numbers, rate, and how often they missed in a row. */
export const byName = ({ items }: PeopleAttendanceList) =>
  Object.fromEntries(
    items.map((item) => [
      item.person.givenName,
      [...numbers(item), attendanceRate(item), item.missedInARow],
    ]),
  );

/** Asks for each report on attendance, and gives the statuses of the answers by path. */
export async function answersTo(browser: TestClient, personId: string) {
  const { from, to } = PERIOD;
  const asked = { from, to };
  const file = { ...asked, format: 'xlsx' };
  const requests = {
    programs: () => browser.get('/api/reports/attendance/programs'),
    summary: () => browser.post('/api/reports/attendance/summary', asked),
    sessions: () => browser.post('/api/reports/attendance/sessions', asked),
    people: () => browser.post('/api/reports/attendance/people', asked),
    summaryFile: () => browser.post('/api/reports/attendance/summary/file', file),
    sessionsFile: () => browser.post('/api/reports/attendance/sessions/file', file),
    peopleFile: () => browser.post('/api/reports/attendance/people/file', file),
    history: () => browser.get(`/api/attendance/people/${personId}?from=${from}&to=${to}`),
    school: () => browser.get('/api/reports/school/attendance?year=2019'),
    schoolFile: () =>
      browser.post('/api/reports/school/attendance/file', { year: 2019, format: 'xlsx' }),
  };
  const statuses: Partial<Record<keyof typeof requests, number>> = {};
  for (const [name, ask] of Object.entries(requests)) {
    statuses[name as keyof typeof requests] = (await ask()).status;
  }
  return statuses;
}
