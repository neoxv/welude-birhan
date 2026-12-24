import type { SessionPeople } from '@wbssms/shared/attendance';
import { afterEach, beforeEach, expect, test } from 'vitest';
import {
  checkIn,
  closeSession,
  correct,
  createProgram,
  openSession,
} from '../support/attendance.ts';
import { cancel, cardOf, codesOf } from '../support/cards.ts';
import type { TestClient } from '../support/client.ts';
import { comparisonOf, join } from '../support/merging.ts';
import { register, YONAS } from '../support/people.ts';
import { queryAsOwner } from '../support/postgres.ts';
import { startTestSystem, type TestSystem } from '../support/system.ts';
import { signInWith, YOUTH } from '../support/users.ts';

/** The attendance of two records that are joined. */

let system: TestSystem;
let officer: TestClient;
let hr: TestClient;
beforeEach(async () => {
  system = await startTestSystem();
  officer = await signInWith(system, { role: 'records_officer' });
  hr = await signInWith(system, { role: 'hr_officer' });
});
afterEach(() => system.stop());

const twice = async () => ({
  kept: await register(officer, YONAS),
  merged: await register(officer, YONAS),
});
/** Who is on the Roster or came, and what they were. */
async function at(sessionId: string) {
  const { items } = (await hr.get(`/api/attendance/sessions/${sessionId}/people`))
    .body as SessionPeople;
  return items.map(({ person, isExpected, record }) => [
    ...[person.id, isExpected, record?.status ?? null],
  ]);
}

test('records are joined during an open Session, and everyone is there once', async () => {
  const lesson = await createProgram(system, 'Bible study', [YOUTH]);
  const session = await openSession(hr, lesson, { time: '12:00' });
  const { kept, merged } = await twice();
  await checkIn(hr, session, merged);
  expect(await at(session)).toHaveLength(2);

  await join(officer, { kept, merged });

  expect(await at(session)).toEqual([[kept, true, 'present']]);
  // The page of the operator still shows the old record.
  const again = await checkIn(hr, session, merged);
  expect(again).toMatchObject({ isRepeat: true, person: { id: kept } });
  expect(await at(session)).toEqual([[kept, true, 'present']]);
  const { missing } = await closeSession(hr, session);
  expect(missing).toBe(0);
  expect(await at(session)).toEqual([[kept, true, 'present']]);
});

test('someone who comes with the old record after the merge is recorded as the kept one', async () => {
  const lesson = await createProgram(system, 'Bible study', [YOUTH]);
  const session = await openSession(hr, lesson, { time: '12:00' });
  const { kept, merged } = await twice();
  await checkIn(hr, session, kept);
  const open = await openSession(hr, await createProgram(system, 'Liturgy'), { time: '12:00' });
  await checkIn(hr, open, merged);
  await checkIn(hr, open, kept);
  expect((await comparisonOf(officer, kept, merged)).outcome.sharedSessions).toBe(1);

  await join(officer, { kept, merged });

  expect(await at(open)).toEqual([[kept, false, 'present']]);
  const other = await openSession(hr, lesson, { time: '12:01' });
  expect((await checkIn(hr, other, merged)).person.id).toBe(kept);
  expect(await at(other)).toEqual([[kept, true, 'present']]);
});

test('a correction with the old record is made to the kept one', async () => {
  const lesson = await createProgram(system, 'Bible study', [YOUTH]);
  const session = await openSession(hr, lesson, { time: '12:00' });
  const { kept, merged } = await twice();
  await closeSession(hr, session);
  await join(officer, { kept, merged });
  expect(await at(session)).toEqual([[kept, true, 'absent']]);
  expect((await correct(hr, session, merged, 'present')).status).toBe(204);
  expect(await at(session)).toEqual([[kept, true, 'present']]);
});

test('the old card checks in the one who is kept, during an open Session and until it closes', async () => {
  const { kept, merged } = await twice();
  const [card, oldCard] = (await codesOf(officer, kept, merged)) as [string, string];
  const lesson = await createProgram(system, 'Bible study', [YOUTH]);
  const session = await openSession(hr, lesson, { time: '12:00' });
  const scan = async (text: string) =>
    (await hr.post(`/api/attendance/sessions/${session}/scans`, { text })).body;

  await join(officer, { kept, merged });

  expect(await scan(oldCard)).toMatchObject({
    ...{ outcome: 'checked_in', isRepeat: false, person: { id: kept } },
  });
  expect(await scan(card)).toMatchObject({
    ...{ outcome: 'checked_in', isRepeat: true, person: { id: kept } },
  });
  // Cancelled on the profile of the one, both stop.
  await cancel(officer, kept, (await cardOf(officer, kept)).code.id);
  for (const text of [card, oldCard]) {
    expect(await scan(text)).toMatchObject({
      ...{ outcome: 'refused', reason: 'card_cancelled', person: { id: kept } },
    });
  }
  await closeSession(hr, session);
  expect(await at(session)).toEqual([[kept, true, 'present']]);
});

test('what the other record said of the same Session stays on record', async () => {
  const lesson = await createProgram(system, 'Bible study', [YOUTH]);
  const session = await openSession(hr, lesson, { time: '12:00' });
  const { kept, merged } = await twice();
  await checkIn(hr, session, merged);
  await closeSession(hr, session);

  await join(officer, { kept, merged });

  expect(await at(session)).toEqual([[kept, true, 'present']]);
  // No page shows this. It is there for whoever has to find out what was so.
  expect(
    await queryAsOwner(
      system.database,
      'SELECT status, status_before_merge FROM attendance.record ORDER BY status',
    ),
  ).toEqual([
    { status: 'present', status_before_merge: null },
    { status: null, status_before_merge: 'absent' },
  ]);
});
