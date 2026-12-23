import { afterEach, beforeEach, expect, test } from 'vitest';
import type { TestClient } from '../support/client.ts';
import { ExampleModule } from '../support/example-module.ts';
import { YOUTH_TO_35 } from '../support/settings.ts';
import { startTestSystem, type TestSystem } from '../support/system.ts';

/** What the settings module offers to the others, asked for by the example module. */

let system: TestSystem;
let almaz: TestClient;
beforeEach(async () => {
  system = await startTestSystem({ modules: [ExampleModule] });
  almaz = await system.signInAsAdministrator();
});
afterEach(() => system.stop());

test('each age has one Section, and a young child none', async () => {
  const letters: Record<number, string | null> = {};
  for (const age of [0, 3, 4, 10, 11, 14, 15, 18, 19, 30, 31, 90]) {
    const { body } = await almaz.get(`/api/example-settings/section?age=${age}&day=2026-12-20`);
    letters[age] = body.letter;
  }

  expect(letters).toEqual({
    ...{ 0: null, 3: null, 4: 'C', 10: 'C', 11: 'J', 14: 'J', 15: 'I', 18: 'I' },
    ...{ 19: 'Y', 30: 'Y', 31: 'A', 90: 'A' },
  });
});

test('an age belongs to the Section of the day asked about, not of today', async () => {
  await almaz.post('/api/sections/age-bands', { startsOn: '2027-01-10', bands: YOUTH_TO_35 });
  const sectionAt33 = async (day: string) =>
    (await almaz.get(`/api/example-settings/section?age=33&day=${day}`)).body.name;

  expect(await sectionAt33('2027-01-09')).toBe('Adults');
  expect(await sectionAt33('2027-01-10')).toBe('Youth');
  system.clock.set('2028-01-01T09:00:00Z');
  expect(await sectionAt33('2027-01-09')).toBe('Adults');
  expect(await sectionAt33('1990-01-01')).toBe('Adults');
});

test('a retired item stays with the records that have it, and no other can choose it', async () => {
  const { lists } = (await almaz.get('/api/lists')).body;
  const [voice, writing] = lists.skills;
  const choose = (list: string, id: string, before?: string) =>
    almaz.get(
      `/api/example-settings/item?list=${list}&id=${id}${before ? `&before=${before}` : ''}`,
    );
  expect((await choose('skills', voice.id)).body).toEqual(voice);

  await almaz.patch(`/api/lists/skills/items/${voice.id}`, { retired: true });

  for (const { status, body } of [
    await choose('skills', voice.id),
    await choose('skills', voice.id, writing.id),
    await choose('occupations', writing.id),
    await choose('skills', '00000000-0000-4000-8000-000000000000'),
  ]) {
    expect([status, body.code]).toEqual([400, 'settings.item_not_offered']);
  }
  expect((await choose('skills', voice.id, voice.id)).body).toEqual({ ...voice, retired: true });
});

test('a new threshold counts at once', async () => {
  await almaz.patch('/api/settings/thresholds', { idleMinutes: 45 });

  expect((await almaz.get('/api/example-settings/thresholds')).body.idleMinutes).toBe(45);
});
