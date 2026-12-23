import { expect } from 'vitest';
import { test } from '../support/test.ts';
import { createUser, signInWith, YOUTH } from '../support/users.ts';

test('the audit log names settings, also within the values that changed', async ({ system }) => {
  const almaz = await system.signInAsAdministrator();
  const { items: units } = (await almaz.get('/api/organization/units')).body;
  const { skills } = (await almaz.get('/api/lists')).body.lists;
  const [first, second] = units;
  await almaz.patch(`/api/sections/${YOUTH}`, { letter: 'P' });
  await almaz.patch(`/api/lists/skills/items/${skills[0].id}`, { retired: true });
  await almaz.post('/api/organization/units', {
    ...{ type: 'office', name: 'Library', parentId: first.id, startsOn: null, endsOn: null },
  });
  await createUser(almaz, 'bekele', [{ role: 'section_head', sectionId: YOUTH }]);

  const auditor = await signInWith(system, { role: 'auditor' });
  const entry = async (action: string) => {
    const { items } = (await auditor.get(`/api/audit-log/entries?action=${action}`)).body;
    return (await auditor.get(`/api/audit-log/entries/${items.at(-1).id}`)).body;
  };

  expect((await entry('settings.section_changed')).record.name).toBe('Youth');
  expect((await entry('settings.item_changed')).record.name).toBe('Voice');
  const added = await entry('settings.unit_added');
  expect(added.record.name).toBe('Library');
  expect(added.names).toEqual({ [first.id]: first.name });
  expect(added.names).not.toHaveProperty(second.id);
  const granted = await entry('identity.role_granted');
  expect(granted.changes.sectionId).toEqual({ old: null, new: YOUTH });
  expect(granted.names).toEqual({ [YOUTH]: 'Youth' });
});
