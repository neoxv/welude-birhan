import { createHash } from 'node:crypto';
import { setTimeout } from 'node:timers/promises';
import { MAX_CARDS_IN_FILE } from '@wbssms/shared/cards';
import { afterAll, beforeAll, expect, test } from 'vitest';
import { print } from '../support/cards.ts';
import { readCards } from '../support/read-cards.ts';
import type { TestClient } from '../support/client.ts';
import { queryAsOwner } from '../support/postgres.ts';
import { startTestSystem, type TestSystem } from '../support/system.ts';
import { CHILDREN, signInWith } from '../support/users.ts';

/** A whole Section on one file: as many cards as a file may hold. */

/** The target for a large report. It takes one or two seconds on a computer of 2024. */
const TARGET_MS = 10_000;
/** What the scanner at the door may wait for an answer. */
const SCAN_TARGET_MS = 1_000;

const hashOf = (code: string) => createHash('sha256').update(code).digest('hex');

let system: TestSystem;
let officer: TestClient;
beforeAll(async () => {
  system = await startTestSystem();
  officer = await signInWith(system, { role: 'records_officer' });
  await queryAsOwner(
    system.database,
    `INSERT INTO people.person
       (id, given_name, father_name, grandfather_name, gender, birth_date, birth_date_precision, phones, skill_ids, learner_from, registered_at)
     SELECT gen_random_uuid(), 'Person' || translate(n::text, '0123456789', 'abcdefghij'), 'Example', 'Woldegiorgis', 'female', '2016-01-01', 'day', '{}', '{}', '2026-01-01', now()
     FROM generate_series(1, ${MAX_CARDS_IN_FILE}) n;
     INSERT INTO people.section_period (id, person_id, section_id, starts_on)
     SELECT gen_random_uuid(), id, '${CHILDREN}', '2026-01-01' FROM people.person;
     ANALYZE;`,
  );
});
afterAll(() => system.stop());

test(
  'others are served while the cards of a whole Section are made',
  { timeout: 60_000 },
  async () => {
    const { items } = (await officer.get(`/api/cards?sectionId=${CHILDREN}`)).body;
    const ids = items.map(({ id }: { id: string }) => id);
    expect(ids).toHaveLength(MAX_CARDS_IN_FILE);

    // The first time, everyone gets a code as well.
    for (const time of ['first', 'second']) {
      let isMade = false as boolean;
      const started = performance.now();
      const making = print(officer, ids).finally(() => (isMade = true));
      let longestWait = 0;
      while (!isMade) {
        const asked = performance.now();
        expect((await officer.get('/api/session')).status).toBe(200);
        longestWait = Math.max(longestWait, performance.now() - asked);
        await setTimeout(20);
      }
      const { status, body } = await making;
      const took = performance.now() - started;

      expect(status).toBe(200);
      console.info(
        `The ${time} time, ${ids.length} cards took ${Math.round(took)} ms and ${Math.round(body.length / 1024)} KB. Others waited at most ${Math.round(longestWait)} ms`,
      );
      expect(took).toBeLessThan(TARGET_MS);
      expect(longestWait).toBeLessThan(SCAN_TARGET_MS);
      if (time === 'second') {
        const pages = await readCards(body, 72);
        expect(pages).toHaveLength(MAX_CARDS_IN_FILE / 10);
        const codes = pages.flatMap((page) => page.codes.map(({ text }) => text));
        // By name, so that a code which nobody was given is not taken for a mistake of the reader.
        const issued = (await queryAsOwner(
          system.database,
          `SELECT encode(token_hash, 'hex') AS hash FROM cards.code WHERE cancelled_at IS NULL`,
        )) as { hash: string }[];
        const known = new Set(issued.map(({ hash }) => hash));
        expect(codes.filter((code) => !known.has(hashOf(code)))).toEqual([]);
        expect(codes.filter((code, place) => codes.indexOf(code) !== place)).toEqual([]);
        expect(codes).toHaveLength(MAX_CARDS_IN_FILE);
      }
    }
  },
);
