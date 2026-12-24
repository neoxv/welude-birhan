import type {
  AttendanceStatus,
  NewProgram,
  NewSessions,
  SessionDetails,
  SessionPeople,
} from '@wbssms/shared/attendance';
import type { TestClient } from './client.ts';
import type { TestSystem } from './system.ts';
import { signInWith } from './users.ts';

/** Creates a Program as an HR Officer and gives its id. Without Sections it is open. */
export async function createProgram(
  system: TestSystem,
  name: string,
  sectionIds: string[] | null = null,
): Promise<string> {
  const officer = await signInWith(system, { role: 'hr_officer' });
  const { status, body } = await officer.post('/api/attendance/programs', {
    name,
    sectionIds,
  } satisfies NewProgram);
  if (status !== 201) throw new Error(`No Program: ${status} ${JSON.stringify(body)}`);
  return body.id;
}

/** Today at 09:00 in Addis Ababa, while the clock of the test system is where it starts. */
export const THIS_MORNING = { date: '2026-12-20', time: '09:00', location: 'Main hall' };

/** Creates one Session and gives its id. */
export async function createSession(
  operator: TestClient,
  programId: string,
  details: Partial<NewSessions> = {},
): Promise<string> {
  const { status, body } = await operator.post('/api/attendance/sessions', {
    ...THIS_MORNING,
    programId,
    ...details,
  });
  if (status !== 201) throw new Error(`No Session: ${status} ${JSON.stringify(body)}`);
  return body.items[0].id;
}

/** Creates one Session, opens it and gives its id. */
export async function openSession(
  operator: TestClient,
  programId: string,
  details: Partial<NewSessions> = {},
): Promise<string> {
  const id = await createSession(operator, programId, details);
  const { status, body } = await operator.post(`/api/attendance/sessions/${id}/open`);
  if (status !== 200) throw new Error(`Not opened: ${status} ${JSON.stringify(body)}`);
  return id;
}

export const findByName = (operator: TestClient, sessionId: string, name: string) =>
  operator.post(`/api/attendance/sessions/${sessionId}/name-search`, { name });

/** Checks someone in by name, because their card is at home, and gives the answer. */
export async function checkIn(operator: TestClient, sessionId: string, personId: string) {
  const { status, body } = await operator.post(`/api/attendance/sessions/${sessionId}/check-ins`, {
    personId,
    reason: 'forgotten',
  });
  if (status !== 200) throw new Error(`Not checked in: ${status} ${JSON.stringify(body)}`);
  return body;
}

/** Corrects someone's record at a closed Session. A null status says that they were not there. */
export const correct = (
  browser: TestClient,
  sessionId: string,
  personId: string,
  status: AttendanceStatus | null,
  reason = 'Signed the paper list',
) =>
  browser.post(`/api/attendance/sessions/${sessionId}/corrections`, { personId, status, reason });

export const close = (operator: TestClient, sessionId: string) =>
  operator.post(`/api/attendance/sessions/${sessionId}/close`);

/** Closes an open Session, which must be possible, and gives the answer. */
export async function closeSession(operator: TestClient, sessionId: string) {
  const { status, body } = await close(operator, sessionId);
  if (status !== 200) throw new Error(`Not closed: ${status} ${JSON.stringify(body)}`);
  return body as SessionDetails;
}

/** What everyone at a Session was, by given name, such as `{ Hana: 'absent' }`. */
export async function attendanceAt(browser: TestClient, sessionId: string) {
  const { status, body } = await browser.get(`/api/attendance/sessions/${sessionId}/people`);
  if (status !== 200) throw new Error(`Not shown: ${status} ${JSON.stringify(body)}`);
  return Object.fromEntries(
    (body as SessionPeople).items.map(({ person, record }) => [
      person.givenName,
      record && record.status,
    ]),
  );
}

/** Begins to enter the attendance of a past Session from a paper list. */
export const enterLater = (
  officer: TestClient,
  sessionId: string,
  reason = 'The power was cut, so there is only a paper list',
) => officer.post(`/api/attendance/sessions/${sessionId}/later-entry`, { reason });

/** Enters someone from the paper list. */
export const enterPerson = (
  officer: TestClient,
  sessionId: string,
  personId: string,
  status: 'present' | 'late' = 'present',
) => officer.post(`/api/attendance/sessions/${sessionId}/later-entry/people`, { personId, status });
