import { dateInAddisAbaba, daysAfter } from '@wbssms/shared/calendar';
import { attendanceRate } from '@wbssms/shared/attendance-reports';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { peopleOf, summaryOf } from './support/attendance-reports.ts';
import { auditEntries } from './support/audit.ts';
import type { TestClient } from './support/client.ts';
import { pairsFor } from './support/merging.ts';
import { register, YONAS } from './support/people.ts';
import { queryAsOwner } from './support/postgres.ts';
import { runCommand } from './support/run-command.ts';
import { search } from './support/searching.ts';
import { ADMINISTRATOR, startTestSystem, type TestSystem } from './support/system.ts';
import { test as testAlone } from './support/test.ts';
import { signInWith } from './support/users.ts';

/** The command that fills an empty system with made-up people, for a trial or to measure speed. */
/** Enough that one of them has the same guardian as a brother or sister, and is like someone else too. */
const PEOPLE = 400;
const staff = (username: string) => ({ username, password: ADMINISTRATOR.password });

describe('a system that was filled', () => {
  let system: TestSystem;
  let officer: TestClient;
  let output: string;
  const today = dateInAddisAbaba(new Date());
  beforeAll(async () => {
    system = await startTestSystem({ administrator: false, now: new Date().toISOString() });
    const result = await runCommand('fill', system.database, ADMINISTRATOR, {
      more: [`${PEOPLE}`],
    });
    output = result.output;
    expect(output).toContain('Done');
    expect(result.exitCode).toBe(0);
    officer = await system.signIn(staff('example-hr-1'));
  }, 180_000);
  afterAll(() => system.stop());

  test('has so many people, all of them plainly made up', async () => {
    const everyone = [];
    for (let page = 1; ; page++) {
      const { items } = (await officer.get(`/api/people?page=${page}`)).body;
      if (items.length === 0) break;
      everyone.push(...items);
    }
    expect(everyone.map(({ grandfatherName }) => grandfatherName)).toEqual(
      everyone.map(() => 'Example'),
    );
    const { total } = (await officer.post('/api/reports/members/list', {})).body;
    expect(total).toBe(PEOPLE);
    // Numbers that begin like this are nobody's own phone.
    const phones = (await queryAsOwner(
      system.database,
      `SELECT DISTINCT left(phone, 7) AS start FROM people.person_record, unnest(phones) phone`,
    )) as { start: string }[];
    expect(phones).toEqual([{ start: '+251900' }]);
  });

  test('has every Section, Category and Status, and Learners', async () => {
    const { byCategory, byStatus, bySection } = (
      await officer.post('/api/reports/members/summary', {})
    ).body;
    for (const row of [...byCategory, ...byStatus]) {
      expect(row.members + row.terminated + row.learners, JSON.stringify(row)).toBeGreaterThan(0);
    }
    for (const row of bySection.filter(
      ({ sectionId }: { sectionId: string | null }) => sectionId,
    )) {
      expect(row.members + row.learners, JSON.stringify(row)).toBeGreaterThan(5);
    }
  });

  test('has twelve weeks of attendance as it could have been', async () => {
    const period = { from: daysAfter(today, -7 * 12), to: today };
    const { total } = await summaryOf(officer, period);
    const rate = attendanceRate(total);
    expect(rate).toBeGreaterThan(50);
    expect(rate).toBeLessThan(85);
    for (const status of ['present', 'late', 'excused', 'absent'] as const) {
      expect(total[status], status).toBeGreaterThan(0);
    }
    expect(total.present).toBeGreaterThan(5 * total.late);
    // Some have stopped coming, and others are always there.
    const away = await peopleOf(officer, { ...period, missedInARow: 4 });
    expect(away.total).toBeGreaterThan(PEOPLE * 0.02);
    expect(away.total).toBeLessThan(PEOPLE * 0.4);
    const byName = await queryAsOwner(
      system.database,
      `SELECT method, count(*)::int FROM attendance.record WHERE method IS NOT NULL GROUP BY 1 ORDER BY 2`,
    );
    expect(byName).toMatchObject([{ method: 'name' }, { method: 'card' }]);
  });

  test('gives everyone something to do', async () => {
    const records = await system.signIn(staff('example-records-1'));
    expect((await pairsFor(records)).length).toBeGreaterThan(0);
    const { items } = (
      await officer.get(
        `/api/attendance/sessions?from=${daysAfter(today, 1)}&to=${daysAfter(today, 14)}`,
      )
    ).body;
    expect(items.length).toBeGreaterThan(0);
    const auditor = await system.signIn(staff('example-auditor'));
    expect((await auditor.get('/api/audit-log/entries')).status).toBe(200);
  });

  test('has twenty staff, who are named with their roles', async () => {
    const accounts = await queryAsOwner(system.database, 'SELECT username FROM identity.account');
    expect(accounts).toHaveLength(20);
    for (const { username } of accounts as { username: string }[]) {
      expect(output).toContain(username);
      await system.signIn(staff(username));
    }
    const head = await system.signIn(staff('example-hr-head'));
    const { items } = (await search(head, { status: 'active', category: 'regular' })).body;
    const decisions = await head.get(`/api/people/${items[0].id}/decisions?on=${today}`);
    expect(decisions.status).toBe(200);
  });

  test('asks its System Administrator to set up two-step sign-in, as after the setup command', async () => {
    system.protectAccounts();
    const almaz = await system.signIn(ADMINISTRATOR);
    expect((await almaz.get('/api/session')).body.mustSetUpTwoStep).toBe(true);
    system.protectAccounts(false);
  });

  test('is not filled again', async () => {
    const again = await runCommand('fill', system.database, staff('bekele'), { more: ['50'] });
    expect(again.exitCode).toBe(1);
    const { total } = (await officer.post('/api/reports/members/list', {})).body;
    expect(total).toBe(PEOPLE);
  });
});

testAlone('a system that someone uses is left as it is', async ({ system }) => {
  await register(await signInWith(system, { role: 'records_officer' }), YONAS);
  const before = await auditEntries(system);

  const { exitCode, output } = await runCommand('fill', system.database, staff('bekele'));

  expect(exitCode).toBe(1);
  expect(output).toContain('Nothing was changed');
  expect(await auditEntries(system)).toEqual(before);
  expect((await system.client().post('/api/session', staff('bekele'))).status).toBe(401);
});

testAlone('so is one that was only set up', async ({ system }) => {
  const { exitCode, output } = await runCommand('fill', system.database, staff('bekele'));

  expect(exitCode).toBe(1);
  expect(output).toContain('Nothing was changed');
  const { items } = (await (await system.signInAsAdministrator()).get('/api/people')).body;
  expect(items).toEqual([]);
});
