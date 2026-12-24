import type { Role } from '@wbssms/shared/identity';
import { expect } from 'vitest';
import { YOUTH_TO_35 } from '../support/settings.ts';
import { test } from '../support/test.ts';
import { signInWith, YOUTH } from '../support/users.ts';

const PATH = '/api/settings/history';

test('every change is kept with its old value, new value, user and time', async ({ system }) => {
  const almaz = await system.signInAsAdministrator();
  const { items: units } = (await almaz.get('/api/organization/units')).body;
  const board = units.find(({ name }: { name: string }) => name === 'Executive Board');
  const { skills } = (await almaz.get('/api/lists')).body.lists;

  await almaz.patch('/api/settings/thresholds', { lockingDays: 14 });
  await almaz.patch(`/api/lists/skills/items/${skills[0].id}`, { name: 'Singing' });
  system.clock.advance({ hours: 1 });
  const { body: library } = await almaz.post('/api/organization/units', {
    ...{ type: 'department', name: 'Library', parentId: board.id, startsOn: null, endsOn: null },
  });
  await almaz.post('/api/sections/age-bands', { startsOn: '2027-01-10', bands: YOUTH_TO_35 });

  const auditor = await signInWith(system, { role: 'auditor' });
  const { status, body } = await auditor.get(PATH);
  expect(status).toBe(200);
  expect(body.next).toBeNull();
  expect(body.items).toHaveLength(5);
  const [adults, youth, added, renamed, thresholds] = body.items;
  expect(thresholds).toEqual({
    id: expect.any(String),
    recordedAt: '2026-12-20T09:00:00.000Z',
    username: 'almaz',
    action: 'settings.thresholds_changed',
    recordType: 'settings.thresholds',
    recordId: 'thresholds',
    changes: { lockingDays: { old: 7, new: 14 } },
    startsOn: null,
  });
  expect(renamed).toMatchObject({
    recordId: skills[0].id,
    changes: { name: { old: 'Voice', new: 'Singing' } },
  });
  expect(added).toMatchObject({
    recordedAt: '2026-12-20T10:00:00.000Z',
    recordId: library.id,
    changes: { parentId: { old: null, new: board.id } },
  });
  expect(youth).toMatchObject({
    recordId: YOUTH,
    changes: { maxAge: { old: 30, new: 35 } },
    startsOn: '2027-01-10',
  });
  expect(body.names).toEqual({
    [adults.recordId]: { texts: 'sections', code: 'adults', name: 'Adults' },
    [YOUTH]: { texts: 'sections', code: 'youth', name: 'Youth' },
    [library.id]: { texts: 'units', code: null, name: 'Library' },
    [board.id]: { texts: 'units', code: 'executive_board', name: 'Executive Board' },
    [skills[0].id]: { texts: 'items.skills', code: 'voice', name: 'Singing' },
  });
  expect((await almaz.get(PATH)).body).toEqual(body);
});

test('a long history is read part by part', async ({ system }) => {
  const almaz = await system.signInAsAdministrator();
  for (let day = 1; day <= 60; day++) {
    if (day !== 7) await almaz.patch('/api/settings/thresholds', { lockingDays: day });
  }

  const latest = (await almaz.get(PATH)).body;
  const earlier = (await almaz.get(`${PATH}?before=${latest.next}`)).body;

  expect(latest.items).toHaveLength(50);
  expect(earlier.next).toBeNull();
  const days = [...latest.items, ...earlier.items].map(({ changes }) => changes.lockingDays.new);
  expect(days).toEqual(
    Array.from({ length: 60 }, (_, index) => 60 - index).filter((day) => day !== 7),
  );
  expect((await almaz.get(`${PATH}?before=yesterday`)).status).toBe(400);
});

test.for<[Role, number]>([
  ['system_administrator', 200],
  ['auditor', 200],
  ['records_officer', 403],
  ['hr_officer', 403],
  ['hr_head', 403],
  ['attendance_operator', 403],
  ['section_head', 403],
])('the history for a user with the role %s: %i', async ([role, expected], { system }) => {
  const user = await signInWith(system, {
    role,
    ...(role === 'section_head' && { sectionId: YOUTH }),
  });

  expect((await user.get(PATH)).status).toBe(expected);
});
