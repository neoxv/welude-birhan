import type { SessionPeople } from '@wbssms/shared/attendance';
import { afterEach, beforeEach, expect, test } from 'vitest';
import {
  checkIn,
  closeSession,
  correct,
  createProgram,
  openSession,
} from '../support/attendance.ts';
import type { TestClient } from '../support/client.ts';
import { ExampleMergeModule } from '../support/example-merge.ts';
import { register, YONAS } from '../support/people.ts';
import { startTestSystem, type TestSystem } from '../support/system.ts';
import { signInWith, YOUTH } from '../support/users.ts';

/** What the attendance module offers to the others, asked for by the example merge. */

let system: TestSystem;
let officer: TestClient;
beforeEach(async () => {
  system = await startTestSystem({ modules: [ExampleMergeModule] });
  officer = await signInWith(system, { role: 'hr_officer' });
});
afterEach(() => system.stop());

/** The attendance of everyone at a Session, by given name. */
async function at(browser: TestClient, sessionId: string) {
  const { items } = (await browser.get(`/api/attendance/sessions/${sessionId}/people`))
    .body as SessionPeople;
  return Object.fromEntries(
    items.map(({ person, record, corrections }) => [
      person.givenName,
      [record?.status ?? null, corrections?.made.length],
    ]),
  );
}

test('all attendance of one person moves to another, also of closed and locked Sessions', async () => {
  const twice = await register(officer, { ...YONAS, givenName: 'Twice' });
  const stays = await register(officer, { ...YONAS, givenName: 'Stays' });
  const lesson = await createProgram(system, 'Bible study', [YOUTH]);
  const liturgy = await createProgram(system, 'Sunday liturgy');
  const session = async (programId: string, time: string, ...came: string[]) => {
    const id = await openSession(officer, programId, { time });
    for (const personId of came) {
      await checkIn(officer, id, personId);
      system.clock.advance({ minutes: 1 });
    }
    await closeSession(officer, id);
    return id;
  };
  const onlyOne = await session(liturgy, '08:00', twice);
  const oneCame = await session(lesson, '08:00', twice);
  const otherCame = await session(lesson, '09:00', stays);
  const bothCame = await session(lesson, '10:00', twice, stays);
  const nobodyCame = await session(lesson, '11:00');
  await correct(officer, oneCame, twice, 'present');
  system.clock.set('2027-02-01T09:00:00Z');
  const viewer = await signInWith(system, { role: 'hr_officer' });
  const first = (await viewer.get(`/api/attendance/sessions/${bothCame}/people`)).body.items[1];

  const { status } = await viewer.post(`/api/example-merge/${twice}/into/${stays}`);

  expect(status).toBe(204);
  expect(await at(viewer, onlyOne)).toEqual({ Stays: ['late', 0] });
  // Of two records, the one of who came is kept, with its corrections.
  expect(await at(viewer, oneCame)).toEqual({ Stays: ['present', 1] });
  for (const id of [otherCame, bothCame]) {
    expect(await at(viewer, id)).toEqual({ Stays: ['late', 0] });
  }
  expect(await at(viewer, nobodyCame)).toEqual({ Stays: ['absent', 0] });
  // Nobody is counted twice, and the earlier check-in is the one that counts.
  const both = await viewer.get(`/api/attendance/sessions/${bothCame}`);
  expect(both.body).toMatchObject({ state: 'locked', late: 1, closing: { absent: 0 } });
  expect(first.person.givenName).toBe('Twice');
  const [kept] = (await viewer.get(`/api/attendance/sessions/${bothCame}/people`)).body.items;
  expect(kept).toMatchObject({ person: { id: stays }, record: first.record });
});
