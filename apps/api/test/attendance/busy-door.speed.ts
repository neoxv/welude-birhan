import { afterAll, beforeAll, expect, test } from 'vitest';
import { createProgram, openSession } from '../support/attendance.ts';
import type { TestClient } from '../support/client.ts';
import { HANA, register } from '../support/people.ts';
import { queryAsOwner } from '../support/postgres.ts';
import { startTestSystem, type TestSystem } from '../support/system.ts';
import { CHILDREN, signInWith } from '../support/users.ts';

/** The target of the spec: 5,000 people, 20 staff at once, 95% of scans within one second. */
const PEOPLE = 5_000;
const OPERATORS = 15;
const SCANS_EACH = 40;
const TARGET_MS = 1_000;

const card = (number: number) => `CARD${number}`;

let system: TestSystem;
beforeAll(async () => {
  system = await startTestSystem();
  await queryAsOwner(
    system.database,
    `INSERT INTO people.person
       (id, given_name, father_name, grandfather_name, gender, birth_date, birth_date_precision, phones, skill_ids, learner_from, registered_at)
     SELECT ('b0000000-0000-4000-8000-' || lpad(n::text, 12, '0'))::uuid,
       'Person' || translate(n::text, '0123456789', 'abcdefghij'), 'Example', 'Example', 'female', '2016-01-01', 'day', '{}', '{}', '2026-01-01', now()
     FROM generate_series(1, ${PEOPLE}) n;
     INSERT INTO people.section_period (id, person_id, section_id, starts_on)
     SELECT gen_random_uuid(), id, '${CHILDREN}', '2026-01-01' FROM people.person;
     INSERT INTO membership.membership (id, person_id, joined_on, member_number)
     SELECT gen_random_uuid(), id, '2026-01-01', 'C18' || right(id::text, 4)
     FROM people.person WHERE right(id::text, 1) IN ('1', '3', '5', '7', '9');
     INSERT INTO membership.category_period (id, membership_id, category, starts_on)
     SELECT gen_random_uuid(), id, 'child', '2026-01-01' FROM membership.membership;
     INSERT INTO membership.status_period (id, membership_id, status, starts_on)
     SELECT gen_random_uuid(), id, 'active', '2026-01-01' FROM membership.membership;
     INSERT INTO cards.code (id, person_id, token_hash, encrypted_token, issued_at)
     SELECT gen_random_uuid(), id, sha256(('CARD' || right(id::text, 12)::int)::bytea), 'not printed here', now()
     FROM people.person;
     ANALYZE;`,
  );
}, 60_000);
afterAll(() => system.stop());

test('20 staff at once: a scan is answered within a second while others work', async () => {
  const officer = await signInWith(system, { role: 'hr_officer' });
  const session = `/api/attendance/sessions/${await openSession(
    officer,
    await createProgram(system, 'Sunday liturgy', [CHILDREN]),
  )}`;
  const work = new AbortController();
  const isDone = () => work.signal.aborted;
  let otherRequests = 0;
  /** Asks for these again and again, with a pause as a person would make. */
  const goOn = async (pause: number, ...requests: (() => ReturnType<TestClient['get']>)[]) => {
    while (!isDone()) {
      for (const request of requests) {
        expect((await request()).status).toBeLessThan(300);
        otherRequests += 1;
      }
      await new Promise((resolve) => setTimeout(resolve, pause));
    }
  };
  const others = [
    // Two watch the whole Session, and three work in the register.
    ...[1, 2].map(() =>
      goOn(
        1_000,
        () => officer.get(session),
        () => officer.get(`${session}/people`),
      ),
    ),
    goOn(200, () => officer.get('/api/people?page=7')),
    goOn(200, () => officer.post(`${session}/name-search`, { name: 'personab' })),
    (async () => {
      while (!isDone()) await register(officer, HANA);
    })(),
  ];

  const times: number[] = [];
  await Promise.all(
    Array.from({ length: OPERATORS }, async (_, index) => {
      const operator = await signInWith(system, { role: 'attendance_operator' });
      // Every scanner page asks now and then how many have come.
      const page = goOn(5_000, () => operator.get(session));
      for (let scanned = 0; scanned < SCANS_EACH; scanned += 1) {
        // Every tenth card was shown to somebody else as well.
        const number = scanned % 10 === 9 ? scanned : index * SCANS_EACH + scanned + 1;
        const started = performance.now();
        const { body } = await operator.post(`${session}/scans`, { text: card(number) });
        times.push(performance.now() - started);
        expect(body.outcome).toBe('checked_in');
        await new Promise((resolve) => setTimeout(resolve, 300));
      }
      void page;
    }),
  );
  work.abort();
  await Promise.all(others);

  times.sort((a, b) => a - b);
  const at = (part: number) => Math.round(times[Math.ceil(times.length * part) - 1]!);
  console.info(
    `${times.length} scans beside ${otherRequests} other requests: ` +
      `half within ${at(0.5)} ms, 95% within ${at(0.95)} ms, all within ${at(1)} ms`,
  );
  expect(at(0.95)).toBeLessThan(TARGET_MS);
}, 60_000);
