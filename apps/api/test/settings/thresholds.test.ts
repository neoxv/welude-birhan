import { expect } from 'vitest';
import { auditEntries } from '../support/audit.ts';
import { test } from '../support/test.ts';
import { signInWith, YOUTH } from '../support/users.ts';

const PATH = '/api/settings/thresholds';
const defaults = { failedAttempts: 5, idleMinutes: 30, lateGraceMinutes: 15, lockingDays: 7 };

test('the thresholds start as the spec says and can be changed one by one', async ({ system }) => {
  const almaz = await system.signInAsAdministrator();
  expect((await almaz.get(PATH)).body).toEqual(defaults);

  const { status, body } = await almaz.patch(PATH, { lateGraceMinutes: 0, lockingDays: 14 });
  await almaz.patch(PATH, { lockingDays: 14 });

  expect(status).toBe(200);
  expect(body).toEqual({ ...defaults, lateGraceMinutes: 0, lockingDays: 14 });
  expect((await almaz.get(PATH)).body).toEqual(body);
  const entries = await auditEntries(system, 'settings.thresholds_changed');
  expect(entries).toHaveLength(1);
  expect(entries[0]).toMatchObject({
    actor_username: 'almaz',
    record_type: 'settings.thresholds',
    changes: { lateGraceMinutes: { old: 15, new: 0 }, lockingDays: { old: 7, new: 14 } },
  });
});

test('a threshold that would switch a protection off is refused', async ({ system }) => {
  const almaz = await system.signInAsAdministrator();

  for (const change of [
    { failedAttempts: 0 },
    { failedAttempts: 1000 },
    { idleMinutes: 0 },
    { idleMinutes: 100_000 },
    { lateGraceMinutes: -1 },
    { lockingDays: 0 },
    { lockingDays: 1.5 },
    { lockingDays: null },
  ]) {
    const { status, body } = await almaz.patch(PATH, change);
    expect([status, body.code], JSON.stringify(change)).toEqual([400, 'app.invalid_request']);
  }
  expect((await almaz.get(PATH)).body).toEqual(defaults);
});

test('only a System Administrator can see and change the thresholds', async ({ system }) => {
  const others = await signInWith(
    system,
    { role: 'records_officer' },
    { role: 'hr_officer' },
    { role: 'hr_head' },
    { role: 'attendance_operator' },
    { role: 'section_head', sectionId: YOUTH },
    { role: 'auditor' },
  );

  expect((await others.get(PATH)).status).toBe(403);
  expect((await others.patch(PATH, { lockingDays: 90 })).status).toBe(403);
});
