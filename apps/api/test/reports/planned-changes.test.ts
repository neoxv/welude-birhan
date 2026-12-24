import { afterAll, beforeAll, expect, test } from 'vitest';
import type { TestClient } from '../support/client.ts';
import { callOff, move, record, signInAsHrHead, suspension } from '../support/decisions.ts';
import { CHILD_FORM, registerMember } from '../support/membership.ts';
import { HANA } from '../support/people.ts';
import { counts, readCsv, rowsOf, save, saved, summary, totals } from '../support/reports.ts';
import { JUNIORS } from '../support/settings.ts';
import { startTestSystem, type TestSystem } from '../support/system.ts';
import { CHILDREN, signInWith } from '../support/users.ts';

/** Hana is a Child in Children. Her suspension and her move are planned for the 28th. */
const TODAY = '2026-12-20';
const PLANNED = '2026-12-28';
let system: TestSystem;
let head: TestClient;
let officer: TestClient;
let auditor: TestClient;
let sectionHead: TestClient;
let hana: string;
beforeAll(async () => {
  system = await startTestSystem();
  head = await signInAsHrHead(system);
  officer = await signInWith(system, { role: 'records_officer' });
  auditor = await signInWith(system, { role: 'auditor' });
  sectionHead = await signInWith(system, { role: 'section_head', sectionId: CHILDREN });
  hana = (await registerMember(officer, HANA, CHILD_FORM)).id;
});
afterAll(() => system.stop());

const list = async (browser: TestClient) =>
  readCsv((await saved(browser, 'members/list', { format: 'csv' })).file);
/** All that the reports of today say to each of them. */
const reports = () =>
  Promise.all([
    ...[head, officer, sectionHead].flatMap((browser) => [summary(browser), list(browser)]),
    totals(auditor),
  ]);

test('a planned change is in no report before it begins, whoever asks', async () => {
  const before = await reports();
  await record(head, hana, suspension(PLANNED, '2027-01-10'), move(JUNIORS, PLANNED));

  expect(await reports()).toEqual(before);
  const refused = [400, 'reports.day_in_future'];
  for (const day of ['2026-12-21', PLANNED]) {
    for (const browser of [head, officer, sectionHead]) {
      expect(await summary(browser, { day })).toEqual(refused);
      for (const report of ['members/list', 'members/summary'] as const) {
        const { status, body } = await save(browser, report, { format: 'pdf', day });
        expect([status, body.code]).toEqual(refused);
      }
    }
    expect(await totals(auditor, day)).toEqual(refused);
    const file = await save(auditor, 'school/totals', { format: 'xlsx', day });
    expect([file.status, file.body.code]).toEqual(refused);
  }
});

test('it counts from its first day, and one that was called off never does', async () => {
  await callOff(head, hana, 'section');
  system.clock.set(`${PLANNED}T09:00:00Z`);

  const { byStatus, bySection, total } = await totals(auditor);
  expect(counts(total)).toEqual([1, 0, 1]);
  expect(rowsOf(byStatus)).toEqual({ suspended: [1, 0, 0], null: [0, 0, 1] });
  expect(rowsOf(bySection)[CHILDREN]).toEqual([1, 0, 0]);
  expect(rowsOf(bySection)[JUNIORS]).toBeUndefined();
  expect(rowsOf((await totals(auditor, TODAY)).byStatus)).toMatchObject({ active: [1, 0, 0] });
});
