import { expect } from 'vitest';
import { auditEntries, whileChangesWait } from '../support/audit.ts';
import type { TestClient } from '../support/client.ts';
import { test } from '../support/test.ts';
import { signInWith, YOUTH } from '../support/users.ts';

const PATH = '/api/organization/units';

interface Unit {
  id: string;
  type: string;
  name: string;
  parentId: string | null;
  active: boolean;
}

async function unitsOf(browser: TestClient) {
  const items = (await browser.get(PATH)).body.items as Unit[];
  const named = (name: string) => items.find((unit) => unit.name === name)!;
  const below = (name: string) =>
    items.filter(({ parentId }) => parentId === named(name).id).map((unit) => unit.name);
  return { items, named, below };
}

const newUnit = (parentId: string | null, name = 'Library') => ({
  ...{ type: 'department', name, parentId, startsOn: null, endsOn: null },
});

test('the organization starts with the structure of the requirements document', async ({
  system,
}) => {
  const almaz = await system.signInAsAdministrator();

  const { items, named, below } = await unitsOf(almaz);

  expect(items.filter(({ parentId }) => parentId === null)).toEqual([named('General Assembly')]);
  expect(named('General Assembly')).toMatchObject({
    type: 'assembly',
    startsOn: null,
    endsOn: null,
    active: true,
  });
  expect(below('General Assembly').sort()).toEqual([
    'Audit & Inspection Council',
    'Management Council',
  ]);
  const { length: coordinations } = items.filter(({ type }) => type === 'coordination');
  expect(coordinations).toBe(7);
  expect(below('Management Council')).toHaveLength(2 + coordinations);
  expect(below('Executive Board').sort()).toEqual([
    'Budget & Property',
    'Development & Charity',
    'Education & Training',
    'HR Administration',
    'Information & Internal Relations',
    'Programs & Conferences',
    'Song & Fine Arts',
  ]);
  expect(below('Education & Training')).toHaveLength(9);
  expect(below('HR Administration').sort()).toEqual([
    ...['Counseling', 'Member Affairs', 'Name Control', 'Repentance'],
  ]);
  expect(below('Information & Internal Relations')).toHaveLength(3);
  expect(below('Song & Fine Arts')).toHaveLength(4);
  expect(items).toHaveLength(1 + 2 + 9 + 7 + 9 + 4 + 3 + 4);
});

test('a unit can be added, moved and ended', async ({ system }) => {
  const almaz = await system.signInAsAdministrator();
  const { named } = await unitsOf(almaz);
  const [board, office] = [named('Executive Board'), named('Management Office')];

  const added = await almaz.post(PATH, { ...newUnit(board.id), startsOn: '2027-01-01' });
  expect(added.status).toBe(201);
  expect(added.body).toEqual({
    ...newUnit(board.id),
    id: expect.any(String),
    code: null,
    startsOn: '2027-01-01',
    active: false,
  });

  const changed = await almaz.patch(`${PATH}/${added.body.id}`, {
    parentId: office.id,
    startsOn: '2026-12-01',
    endsOn: '2026-12-31',
  });
  expect(changed.status).toBe(200);
  expect(changed.body).toMatchObject({ name: 'Library', parentId: office.id, active: true });
  await almaz.patch(`${PATH}/${added.body.id}`, { name: 'Library' });
  // The last day, in the time of Addis Ababa.
  system.clock.set('2026-12-31T20:59:59Z');
  expect((await unitsOf(almaz)).named('Library').active).toBe(true);
  system.clock.set('2026-12-31T21:00:00Z');
  expect((await unitsOf(almaz)).named('Library').active).toBe(false);

  expect(await auditEntries(system, 'settings.unit_added')).toMatchObject([
    { record_type: 'settings.unit', record_id: added.body.id, actor_username: 'almaz' },
  ]);
  const changes = await auditEntries(system, 'settings.unit_changed');
  expect(changes.map((entry) => entry.changes)).toEqual([
    {
      parentId: { old: board.id, new: office.id },
      startsOn: { old: '2027-01-01', new: '2026-12-01' },
      endsOn: { old: null, new: '2026-12-31' },
    },
  ]);
});

test('ending a unit ends everything below it', async ({ system }) => {
  const almaz = await system.signInAsAdministrator();
  const { named } = await unitsOf(almaz);

  await almaz.patch(`${PATH}/${named('Executive Board').id}`, { endsOn: '2026-12-19' });

  const after = await unitsOf(almaz);
  for (const name of ['Executive Board', 'Song & Fine Arts', 'Festivals']) {
    expect(after.named(name).active, name).toBe(false);
  }
  expect(after.named('Management Office').active).toBe(true);
});

test('a unit cannot end before it starts, or belong to itself, to nothing or below itself', async ({
  system,
}) => {
  const almaz = await system.signInAsAdministrator();
  const { named } = await unitsOf(almaz);
  const board = named('Executive Board');
  const change = (body: object) => almaz.patch(`${PATH}/${board.id}`, body);
  const nowhere = '00000000-0000-4000-8000-000000000000';

  await change({ endsOn: '2026-12-31' });
  for (const [refused, reason] of [
    [await change({ startsOn: '2027-01-01' }), 'ends_before_start'],
    [await change({ parentId: board.id }), 'unit_below_itself'],
    [await change({ parentId: named('Festivals').id }), 'unit_below_itself'],
    [await change({ parentId: nowhere }), 'parent_not_found'],
    [await almaz.post(PATH, newUnit(nowhere)), 'parent_not_found'],
  ] as const) {
    expect([refused.status, refused.body.code]).toEqual([400, `settings.${reason}`]);
  }
  const unknown = await almaz.patch(`${PATH}/${nowhere}`, { name: 'Library' });
  expect([unknown.status, unknown.body.code]).toEqual([404, 'settings.unit_not_found']);
  const amharic = await almaz.post(PATH, newUnit(board.id, String.fromCodePoint(0x1218)));
  expect([amharic.status, amharic.body.code]).toEqual([400, 'app.invalid_request']);
});

test('two moves at once cannot put two units below each other', async ({ system }) => {
  const almaz = await system.signInAsAdministrator();
  const { named } = await unitsOf(almaz);
  const [song, budget] = [named('Song & Fine Arts'), named('Budget & Property')];

  const answers = await whileChangesWait(system, 2, () => [
    almaz.patch(`${PATH}/${song.id}`, { parentId: budget.id }),
    almaz.patch(`${PATH}/${budget.id}`, { parentId: song.id }),
  ]);

  expect(answers.map(({ status }) => status).sort()).toEqual([200, 400]);
});

test('only a System Administrator can see and change the organization', async ({ system }) => {
  const others = await signInWith(
    system,
    { role: 'records_officer' },
    { role: 'hr_officer' },
    { role: 'hr_head' },
    { role: 'attendance_operator' },
    { role: 'section_head', sectionId: YOUTH },
    { role: 'auditor' },
  );

  for (const { status } of [
    await others.get(PATH),
    await others.post(PATH, newUnit(null)),
    await others.patch(`${PATH}/${YOUTH}`, { name: 'Library' }),
  ]) {
    expect(status).toBe(403);
  }
});
