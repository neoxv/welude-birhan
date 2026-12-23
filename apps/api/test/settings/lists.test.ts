import { expect } from 'vitest';
import { auditEntries } from '../support/audit.ts';
import { test } from '../support/test.ts';
import { signInWith, YOUTH } from '../support/users.ts';

interface Item {
  id: string;
  code: string | null;
  name: string;
  retired: boolean;
  fixed: boolean;
}

test('every signed-in user can read the lists, which start with the words of the school', async ({
  system,
}) => {
  const head = await signInWith(system, { role: 'section_head', sectionId: YOUTH });

  const { status, body } = await head.get('/api/lists');

  expect(status).toBe(200);
  const names = (list: string) => body.lists[list].map(({ name }: Item) => name);
  expect(names('relationships')).toEqual(['Guardian', 'Parent', 'Spouse', 'Sibling']);
  expect(names('skills')).toEqual(['Voice', 'Writing', 'Technology', 'Law', 'Accounting']);
  expect(names('termination_reasons')).toHaveLength(7);
  for (const list of ['education_levels', 'employment', 'occupations', 'repentance_statuses']) {
    expect(names(list).length, list).toBeGreaterThan(0);
  }
  const fixed = Object.values(body.lists as Record<string, Item[]>)
    .flat()
    .filter((item) => item.fixed);
  expect(fixed.map(({ code }) => code)).toEqual([
    ...['guardian', 'parent', 'spouse', 'sibling'],
    ...['death', 'withdrawal', 'transfer_out'],
  ]);
  expect((await system.client().get('/api/lists')).status).toBe(401);
});

test('an item can be added, renamed, retired and brought back', async ({ system }) => {
  const almaz = await system.signInAsAdministrator();
  const occupations = async () => (await almaz.get('/api/lists')).body.lists.occupations as Item[];

  const added = await almaz.post('/api/lists/occupations/items', { name: ' Weaver ' });
  expect(added.status).toBe(201);
  expect(added.body).toEqual({
    id: expect.any(String),
    code: null,
    name: 'Weaver',
    retired: false,
    fixed: false,
  });
  expect((await occupations()).at(-1)).toEqual(added.body);
  const path = `/api/lists/occupations/items/${added.body.id}`;

  const renamed = await almaz.patch(path, { name: 'Weaver or tailor' });
  expect(renamed.body).toEqual({ ...added.body, name: 'Weaver or tailor' });
  const retired = await almaz.patch(path, { retired: true });
  expect(retired.body).toEqual({ ...renamed.body, retired: true });
  // It stays in the list, so that records that name it can still be read.
  expect((await occupations()).at(-1)).toEqual(retired.body);
  await almaz.patch(path, { retired: true });
  const restored = await almaz.patch(path, { retired: false });
  expect(restored.body).toEqual(renamed.body);

  const entries = (await auditEntries(system)).filter(
    ({ record_type }) => record_type === 'settings.list_item',
  );
  expect(entries.map(({ action, changes }) => [action, changes])).toEqual([
    [
      'settings.item_added',
      { list: { old: null, new: 'occupations' }, name: { old: null, new: 'Weaver' } },
    ],
    ['settings.item_changed', { name: { old: 'Weaver', new: 'Weaver or tailor' } }],
    ['settings.item_changed', { retired: { old: false, new: true } }],
    ['settings.item_changed', { retired: { old: true, new: false } }],
  ]);
  expect(entries.every(({ record_id }) => record_id === added.body.id)).toBe(true);
});

test('a reason that a rule depends on can be renamed but not retired', async ({ system }) => {
  const almaz = await system.signInAsAdministrator();
  const [death] = (await almaz.get('/api/lists')).body.lists.termination_reasons as [Item];
  const path = `/api/lists/termination_reasons/items/${death.id}`;

  const retired = await almaz.patch(path, { retired: true });
  const renamed = await almaz.patch(path, { name: 'Passed away' });

  expect([retired.status, retired.body.code]).toEqual([409, 'settings.item_fixed']);
  expect(renamed.body).toEqual({ ...death, name: 'Passed away' });
});

test('a list cannot have the same name twice, but two lists can', async ({ system }) => {
  const almaz = await system.signInAsAdministrator();
  const add = (list: string, name: string) => almaz.post(`/api/lists/${list}/items`, { name });

  const [first, second] = await Promise.all([add('skills', 'Weaving'), add('skills', 'WEAVING')]);
  expect([first.status, second.status].sort()).toEqual([201, 409]);
  const taken = await add('skills', 'law');
  expect([taken.status, taken.body.code]).toEqual([409, 'settings.name_taken']);
  expect((await add('occupations', 'Weaving')).status).toBe(201);
  const { skills } = (await almaz.get('/api/lists')).body.lists;
  const renamed = await almaz.patch(`/api/lists/skills/items/${skills[0].id}`, { name: 'Law' });
  expect([renamed.status, renamed.body.code]).toEqual([409, 'settings.name_taken']);
});

test('an item needs a list that exists and a name in English', async ({ system }) => {
  const almaz = await system.signInAsAdministrator();
  const { skills } = (await almaz.get('/api/lists')).body.lists;
  const amharic = String.fromCodePoint(0x12f5, 0x121d, 0x133d);

  for (const refused of [
    await almaz.post('/api/lists/skills/items', { name: amharic }),
    await almaz.post('/api/lists/skills/items', { name: '  ' }),
    await almaz.patch(`/api/lists/skills/items/${skills[0].id}`, { name: `Voice ${amharic}` }),
    await almaz.post('/api/lists/colours/items', { name: 'Green' }),
  ]) {
    expect([refused.status, refused.body.code]).toEqual([400, 'app.invalid_request']);
  }
  const elsewhere = await almaz.patch(`/api/lists/occupations/items/${skills[0].id}`, {
    name: 'Singer',
  });
  expect([elsewhere.status, elsewhere.body.code]).toEqual([404, 'settings.item_not_found']);
});

test('only a System Administrator can change a list', async ({ system }) => {
  const others = await signInWith(
    system,
    { role: 'records_officer' },
    { role: 'hr_officer' },
    { role: 'hr_head' },
    { role: 'attendance_operator' },
    { role: 'section_head', sectionId: YOUTH },
    { role: 'auditor' },
  );
  const { skills } = (await others.get('/api/lists')).body.lists;

  for (const { status } of [
    await others.post('/api/lists/skills/items', { name: 'Weaving' }),
    await others.patch(`/api/lists/skills/items/${skills[0].id}`, { retired: true }),
  ]) {
    expect(status).toBe(403);
  }
});
