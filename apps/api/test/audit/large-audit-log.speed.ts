import { afterAll, beforeAll, expect, test } from 'vitest';
import { FILLED, fillAuditLog } from '../support/audit.ts';
import type { TestClient } from '../support/client.ts';
import { startTestSystem, type TestSystem } from '../support/system.ts';
import { signInWith } from '../support/users.ts';

/**
 * The target is one second with a million entries. By default a tenth of that must be answered in a
 * tenth of the time. To measure the real thing:
 *
 *     AUDIT_LOG_SIZE=1000000 npm run test:speed -- large-audit-log
 */
const SIZE = Number(process.env.AUDIT_LOG_SIZE ?? 100_000);
const LIMIT = (1000 * SIZE) / 1_000_000;

let system: TestSystem;
let auditor: TestClient;
beforeAll(async () => {
  system = await startTestSystem();
  await fillAuditLog(system, SIZE);
  auditor = await signInWith(system, { role: 'auditor' });
}, 180_000);
afterAll(() => system.stop());

const common = 'example.checked_in';
const searches: [string, Record<string, string>, (number | 'none')?][] = [
  ['everything', {}],
  ['the busiest user', { userId: FILLED.userId(1) }],
  ['a user who does little', { userId: FILLED.userId(20) }],
  ['a person', { person: FILLED.personId(2500) }],
  ['a person nobody touched', { person: FILLED.personId(9999) }, 'none'],
  ['a common action', { action: common }],
  ['a record type', { recordType: 'identity.account' }],
  ['a record', { recordId: FILLED.personId(2500) }],
  ['one day', { from: '2022-06-01', to: '2022-06-01' }],
  ['the first years', { to: '2020-12-31' }],
  ['user, action and dates', { userId: FILLED.userId(3), action: common, to: '2021-12-31' }],
  ['a user and a person', { userId: FILLED.userId(1), person: FILLED.personId(77) }],
  // Each part is common, but nothing has both: the slowest kind of search.
  ['two parts that never meet', { recordType: 'identity.account', action: common }, 'none'],
  [
    'parts that never meet, with a user and dates',
    {
      userId: FILLED.userId(1),
      recordType: 'example.person',
      action: common,
      from: '2019-06-01',
      to: '2026-06-01',
    },
    'none',
  ],
];

/** The quickest of three, so that something else running on the computer does not fail the test. */
async function answerTo(path: string) {
  const times: number[] = [];
  let body;
  for (let attempt = 0; attempt < 3; attempt++) {
    const start = performance.now();
    const response = await auditor.get(path);
    times.push(performance.now() - start);
    expect(response.status).toBe(200);
    ({ body } = response);
  }
  if (process.env.AUDIT_LOG_SIZE) {
    console.log(path, times.map((time) => `${Math.round(time)} ms`).join(', '));
  }
  expect(Math.min(...times), path).toBeLessThan(LIMIT);
  return body;
}
const entries = (filters: Record<string, string>) =>
  `/api/audit-log/entries?${new URLSearchParams(filters)}`;

test.each(searches)('finds %s in a large log quickly', async (_, filters, expected) => {
  const { items } = await answerTo(entries(filters));

  if (expected === 'none') expect(items).toEqual([]);
  else expect(items.length).toBeGreaterThan(0);
});

test('a page near the end comes as quickly as the first', async () => {
  // The entries of the first days are the last pages, whatever was searched for.
  const searched: Record<string, string>[] = [
    {},
    { action: common },
    { userId: FILLED.userId(1), action: common },
  ];
  for (const filters of searched) {
    const { items } = await answerTo(entries({ ...filters, to: '2019-02-01' }));
    const { items: next } = await answerTo(entries({ ...filters, before: items[0].id }));
    expect(next[0].id).toBe(items[1].id);
  }
});

test('the choices for the filters come quickly', async () => {
  const { users, actions } = await answerTo('/api/audit-log/filters');

  // Those who filled the log, the administrator and the auditor.
  expect(users).toHaveLength(22);
  expect(actions).toContain(common);
});
