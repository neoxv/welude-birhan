import type { NewProgram, NewSessions } from '@wbssms/shared/attendance';
import type { TestClient } from './client.ts';
import { queryAsOwner } from './postgres.ts';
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

/**
 * Ends an open Session. There is no route for this until Sessions can be closed (#20), which should
 * then replace this.
 */
export const closeSession = (system: TestSystem, id: string): Promise<unknown> =>
  queryAsOwner(system.database, `${CLOSE} '${id}'`);
export const CLOSE = `UPDATE attendance.session SET closed_at = opened_at + interval '2 hours' WHERE id =`;
