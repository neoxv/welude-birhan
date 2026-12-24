import type { Role } from '@wbssms/shared/identity';
import { expect } from 'vitest';
import { Encryption } from '../../src/platform/encryption.ts';
import { auditEntries, whileChangesWait } from '../support/audit.ts';
import type { TestClient } from '../support/client.ts';
import {
  edit,
  editSpiritual,
  historyOf,
  item,
  openDetails,
  openSpiritual,
  spiritualHistoryOf,
} from '../support/editing.ts';
import { join } from '../support/merging.ts';
import { HANA, register, YONAS } from '../support/people.ts';
import { queryAsOwner } from '../support/postgres.ts';
import { ENCRYPTION_KEY, type TestSystem } from '../support/system.ts';
import { test } from '../support/test.ts';
import { CHILDREN, signInWith, YOUTH } from '../support/users.ts';

const result = async (request: ReturnType<TestClient['get']>) => {
  const { status, body } = await request;
  return status === 204 ? status : [status, body.code];
};
const refused = [403, 'app.no_access'];
const pathOf = (id: string) => `/api/people/${id}/spiritual-details`;
const spiritual = async (browser: TestClient, id: string) => {
  const { version, details } = (await browser.get(pathOf(id))).body;
  expect(version).toEqual(expect.any(Number));
  return details;
};
const views = (system: TestSystem) => auditEntries(system, 'spiritual.details_viewed');

/** Adds an item to the list, because it starts with only one. */
async function repentanceStatus(system: TestSystem, name: string): Promise<string> {
  const administrator = await system.signInAsAdministrator();
  return (await administrator.post('/api/lists/repentance_statuses/items', { name })).body.id;
}

test('an HR Officer records them, and an HR Head sees them with their history', async ({
  system,
}) => {
  const officer = await signInWith(system, { role: 'hr_officer' });
  const head = await signInWith(system, { role: 'hr_head' });
  const id = await register(officer, YONAS);
  const regular = await item(officer, 'repentance_statuses', 'Regular');
  const begun = await repentanceStatus(system, 'Has begun');
  expect(await spiritual(head, id)).toEqual({ confessorFather: null, repentanceStatusId: null });

  const attempt = (changes: object, reason: string | null) =>
    result(editSpiritual(officer, id, changes, reason));
  expect(await attempt({ confessorFather: ' Abba  Tesfa ' }, null)).toBe(204);
  expect(await attempt({ repentanceStatusId: begun }, null)).toBe(204);
  expect(await attempt({ repentanceStatusId: regular }, null)).toEqual([
    400,
    'editing.reason_needed',
  ]);
  expect(await attempt({ confessorFather: null }, null)).toEqual([400, 'editing.reason_needed']);
  system.clock.set('2026-12-21T07:30:00Z');
  expect(await attempt({ repentanceStatusId: regular }, 'Abba Tesfa told us')).toBe(204);

  expect(await spiritual(head, id)).toEqual({
    confessorFather: 'Abba Tesfa',
    repentanceStatusId: regular,
  });
  const username = (await officer.get('/api/session')).body.user.username;
  const items = await spiritualHistoryOf(head, id);
  expect(items).toHaveLength(3);
  expect(items[0]).toEqual({
    id: expect.any(String),
    changedAt: '2026-12-21T07:30:00.000Z',
    username,
    isOfOther: false,
    reason: 'Abba Tesfa told us',
    changes: [{ field: 'repentanceStatusId', old: begun, new: regular }],
  });
  expect(items[2]).toMatchObject({
    reason: null,
    changes: [{ field: 'confessorFather', old: null, new: 'Abba Tesfa' }],
  });
});

test('the repentance status comes from its list', async ({ system }) => {
  const administrator = await system.signInAsAdministrator();
  const officer = await signInWith(system, { role: 'hr_officer' });
  const begun = await repentanceStatus(system, 'Has begun');
  const id = await register(officer, YONAS);
  const attempt = (repentanceStatusId: string, who = id) =>
    result(editSpiritual(officer, who, { repentanceStatusId, confessorFather: 'Abba Tesfa' }));

  for (const wrong of [crypto.randomUUID(), await item(officer, 'skills', 'Voice')]) {
    expect(await attempt(wrong)).toEqual([400, 'settings.item_not_offered']);
  }
  expect((await spiritual(officer, id)).confessorFather).toBeNull();
  expect(await attempt(begun)).toBe(204);
  await administrator.patch(`/api/lists/repentance_statuses/items/${begun}`, { retired: true });

  // It stays with those who have it, whatever else about them changes.
  expect(await result(editSpiritual(officer, id, { confessorFather: 'Abba Haile' }))).toBe(204);
  expect((await spiritual(officer, id)).repentanceStatusId).toBe(begun);
  const other = await register(officer, { ...YONAS, givenName: 'Abel' });
  expect(await attempt(begun, other)).toEqual([400, 'settings.item_not_offered']);
});

test('for every other role they are absent, and asking for them is refused', async ({ system }) => {
  const officer = await signInWith(system, { role: 'hr_officer' });
  const id = await register(officer, HANA);
  await editSpiritual(officer, id, { confessorFather: 'Abba Tesfa' }, null);
  const empty = await register(officer, { ...HANA, givenName: 'Ruth' });

  for (const role of [
    'system_administrator',
    'records_officer',
    'attendance_operator',
    'section_head',
    'auditor',
  ] as Role[]) {
    const viewer = await signInWith(system, {
      role,
      ...(role === 'section_head' && { sectionId: CHILDREN }),
    });
    // The same answer whether or not something is recorded.
    for (const person of [id, empty]) {
      expect(await result(viewer.get(pathOf(person))), role).toEqual(refused);
      expect(await result(viewer.get(`${pathOf(person)}/history`)), role).toEqual(refused);
      const change = { version: 1, changes: { confessorFather: null }, reason: 'Curious' };
      expect(await result(viewer.patch(pathOf(person), change)), role).toEqual(refused);
    }
    for (const path of ['', '/details', '/history', '/family']) {
      const { body } = await viewer.get(`/api/people/${id}${path}`);
      expect(JSON.stringify(body), `${role} ${path}`).not.toMatch(
        /spiritual|confessor|repent|Abba Tesfa/i,
      );
    }
  }
  expect((await system.client().get(pathOf(id))).status).toBe(401);
  expect((await spiritual(officer, id)).confessorFather).toBe('Abba Tesfa');
});

test('an HR Head sees them but cannot change them', async ({ system }) => {
  const officer = await signInWith(system, { role: 'hr_officer' });
  const id = await register(officer, YONAS);
  const head = await signInWith(system, { role: 'hr_head' });

  expect(await result(editSpiritual(head, id, { confessorFather: 'Abba Tesfa' }))).toEqual(refused);
  expect((await spiritual(head, id)).confessorFather).toBeNull();
});

test('HR of one Section reaches only the people in it', async ({ system }) => {
  const officer = await signInWith(system, { role: 'hr_officer' });
  const [hana, yonas] = [await register(officer, HANA), await register(officer, YONAS)];
  const ofYouth = await signInWith(system, { role: 'hr_officer', sectionId: YOUTH });

  expect(await result(editSpiritual(ofYouth, yonas, { confessorFather: 'Abba Tesfa' }))).toBe(204);
  const change = { version: 0, changes: { confessorFather: 'Abba Tesfa' } };
  for (const id of [hana, crypto.randomUUID()]) {
    expect(await result(ofYouth.get(pathOf(id)))).toEqual(refused);
    expect(await result(ofYouth.get(`${pathOf(id)}/history`))).toEqual(refused);
    expect(await result(ofYouth.patch(pathOf(id), change))).toEqual(refused);
  }
  const unknown = await officer.get(pathOf(crypto.randomUUID()));
  expect([unknown.status, unknown.body.code]).toEqual([404, 'people.person_not_found']);
});

test('others cannot tell from the record that they changed', async ({ system }) => {
  const officer = await signInWith(system, { role: 'hr_officer' });
  const records = await signInWith(system, { role: 'records_officer' });
  const id = await register(records, YONAS);
  const before = (await records.get(`/api/people/${id}/details`)).body;
  const save = await openDetails(records, id);

  await editSpiritual(officer, id, { confessorFather: 'Abba Tesfa' }, null);

  expect((await records.get(`/api/people/${id}/details`)).body).toEqual(before);
  expect(await historyOf(records, id)).toEqual([]);
  expect(await result(save({ kebele: '7' }))).toBe(204);
});

test('every view is logged, also of the past ones, with who looked', async ({ system }) => {
  const officer = await signInWith(system, { role: 'hr_officer' });
  const head = await signInWith(system, { role: 'hr_head' });
  const id = await register(officer, YONAS);
  await editSpiritual(officer, id, { confessorFather: 'Abba Tesfa' }, null);
  const before = (await views(system)).length;

  await head.get(pathOf(id));
  await head.get(`${pathOf(id)}/history`);
  await head.get(pathOf(id));

  const entries = (await views(system)).slice(before);
  expect(entries).toHaveLength(3);
  for (const entry of entries) {
    expect(entry).toMatchObject({
      actor_id: (await head.get('/api/session')).body.user.id,
      record_type: 'people.person',
      record_id: id,
      person_id: id,
      changes: {},
      details: {},
    });
  }
  // Nothing else shows them, so nothing else is logged as if it did.
  await head.get(`/api/people/${id}`);
  await head.get(`/api/people/${id}/history`);
  expect(await views(system)).toHaveLength(before + 3);
});

test('a change is in the audit log without any value', async ({ system }) => {
  const officer = await signInWith(system, { role: 'hr_officer' });
  const id = await register(officer, YONAS);
  await editSpiritual(officer, id, { confessorFather: 'Abba Tesfa' }, null);
  await editSpiritual(officer, id, { confessorFather: 'Abba Haile' }, 'He asked for another');
  // Saving the same again is no change.
  await editSpiritual(officer, id, { confessorFather: 'Abba Haile' }, null);

  const entries = await auditEntries(system, 'spiritual.details_changed');
  expect(entries).toHaveLength(2);
  expect(entries[1]).toMatchObject({
    record_type: 'people.person',
    record_id: id,
    person_id: id,
    changes: { confessorFather: { sensitive: true } },
    details: {},
  });
  expect(JSON.stringify(await auditEntries(system))).not.toMatch(/Abba|another/);
});

test('they are encrypted in the database, the past ones and the reasons too', async ({
  system,
}) => {
  const officer = await signInWith(system, { role: 'hr_officer' });
  const id = await register(officer, YONAS);
  const regular = await item(officer, 'repentance_statuses', 'Regular');
  await editSpiritual(officer, id, { confessorFather: 'Tesfamariam', repentanceStatusId: regular });
  await editSpiritual(officer, id, { confessorFather: 'Hailemikael' }, 'Moved to Gondar');

  const tables = (await queryAsOwner(
    system.database,
    `SELECT format('%I.%I', schemaname, tablename) AS name FROM pg_tables
     WHERE schemaname IN ('people', 'audit')`,
  )) as { name: string }[];
  let stored = '';
  for (const { name } of tables) {
    stored += JSON.stringify(await queryAsOwner(system.database, `SELECT * FROM ${name}`));
  }

  expect(tables.map(({ name }) => name)).toContain('people.spiritual_details');
  expect(stored).toContain(id);
  for (const secret of ['Tesfamariam', 'Hailemikael', 'Gondar', regular]) {
    expect(stored).not.toContain(secret);
  }
});

test('not even their length in the database tells which are recorded, or what changed', async ({
  system,
}) => {
  const officer = await signInWith(system, { role: 'hr_officer' });
  const regular = await item(officer, 'repentance_statuses', 'Regular');
  const [abel, biruk, dawit] = [
    await register(officer, { ...YONAS, givenName: 'Abel' }),
    await register(officer, { ...YONAS, givenName: 'Biruk' }),
    await register(officer, { ...YONAS, givenName: 'Dawit' }),
  ];
  await editSpiritual(officer, abel, { confessorFather: 'Abba' }, null);
  await editSpiritual(officer, biruk, { repentanceStatusId: regular }, null);
  const first = { confessorFather: 'T'.repeat(60), repentanceStatusId: regular };
  await editSpiritual(officer, dawit, first, null);
  // A letter outside English takes more room.
  const longest = '\u20ac'.repeat(300);
  const both = { confessorFather: 'H'.repeat(60), repentanceStatusId: null };
  expect(await result(editSpiritual(officer, dawit, both, longest))).toBe(204);
  await editSpiritual(officer, abel, { confessorFather: null }, 'Wrong');
  // Joining records writes too: what is added to the one, and what only the other one said.
  await editSpiritual(officer, biruk, { confessorFather: 'Abba Girma' }, null);
  const records = await signInWith(system, { role: 'records_officer' });
  await join(records, { kept: dawit, merged: biruk });

  for (const [table, rows] of [
    ['spiritual_details', 3],
    ['spiritual_change', 8],
  ] as const) {
    const lengths = (await queryAsOwner(
      system.database,
      `SELECT length(encrypted) AS length FROM people.${table}`,
    )) as { length: number }[];
    expect(lengths, table).toHaveLength(rows);
    expect(new Set(lengths.map(({ length }) => length)).size, table).toBe(1);
  }
  expect(
    (await spiritualHistoryOf(officer, dawit)).map(({ reason }: { reason: string }) => reason),
  ).toContain(longest);
});

test('what was encrypted at its own length, as at first, can still be read and changed', async ({
  system,
}) => {
  const officer = await signInWith(system, { role: 'hr_officer' });
  const id = await register(officer, YONAS);
  await editSpiritual(officer, id, { confessorFather: 'Abba Tesfa' }, null);
  const [{ id: changeId }] = await spiritualHistoryOf(officer, id);
  const encryption = new Encryption(Buffer.from(ENCRYPTION_KEY, 'base64'));
  const details = encryption.encrypt(
    '{"confessorFather":"Abba Girma","repentanceStatusId":null}',
    `people.spiritual_details:${id}`,
  );
  const change = encryption.encrypt(
    '{"reason":null,"changes":[{"field":"confessorFather","old":null,"new":"Abba Girma"}]}',
    `people.spiritual_change:${changeId}`,
  );
  await queryAsOwner(
    system.database,
    `UPDATE people.spiritual_details SET encrypted = '${details}'`,
  );
  await queryAsOwner(system.database, `UPDATE people.spiritual_change SET encrypted = '${change}'`);

  expect((await spiritual(officer, id)).confessorFather).toBe('Abba Girma');
  expect(await result(editSpiritual(officer, id, { confessorFather: 'Abba Haile' }))).toBe(204);
  expect((await spiritual(officer, id)).confessorFather).toBe('Abba Haile');
  expect(await spiritualHistoryOf(officer, id)).toMatchObject([
    { changes: [{ old: 'Abba Girma', new: 'Abba Haile' }] },
    { changes: [{ old: null, new: 'Abba Girma' }] },
  ]);
});

test('values that were moved to another person in the database are not shown', async ({
  system,
}) => {
  const officer = await signInWith(system, { role: 'hr_officer' });
  const [yonas, abel] = [
    await register(officer, YONAS),
    await register(officer, { ...YONAS, givenName: 'Abel' }),
  ];
  for (const id of [yonas, abel]) {
    await editSpiritual(officer, id, { confessorFather: 'Abba Tesfa' }, null);
  }
  const save = await openSpiritual(officer, abel);
  await queryAsOwner(
    system.database,
    `UPDATE people.spiritual_details SET encrypted =
       (SELECT encrypted FROM people.spiritual_details WHERE person_id = '${yonas}')
     WHERE person_id = '${abel}'`,
  );

  expect(await result(officer.get(pathOf(abel)))).toEqual([500, 'spiritual.unreadable']);
  // Nor are they replaced, because another key may still open them.
  expect(await result(save({ confessorFather: 'Abba Haile' }))).toEqual([
    500,
    'spiritual.unreadable',
  ]);
  expect((await spiritual(officer, yonas)).confessorFather).toBe('Abba Tesfa');
});

test('of two HR Officers who edit at the same moment, the later one is told', async ({
  system,
}) => {
  const officers = [
    await signInWith(system, { role: 'hr_officer' }),
    await signInWith(system, { role: 'hr_officer' }),
  ] as const;
  const id = await register(officers[0], YONAS);

  // First with nothing recorded yet, then with something.
  for (const [round, names] of [
    ['Abba Tesfa', 'Abba Haile'],
    ['Abba Girma', 'Abba Dawit'],
  ].entries()) {
    const saves = [
      await openSpiritual(officers[0], id),
      await openSpiritual(officers[1], id),
    ] as const;
    const results = await whileChangesWait(system, 2, (waiting) => [
      result(saves[0]({ confessorFather: names[0] })),
      waiting(1).then(() => result(saves[1]({ confessorFather: names[1] }))),
    ]);

    expect(results).toEqual([204, [409, 'editing.changed_meanwhile']]);
    expect((await spiritual(officers[0], id)).confessorFather).toBe(names[0]);
    expect(await spiritualHistoryOf(officers[0], id)).toHaveLength(round + 1);
  }
  // Someone who changes the other details is not in the way.
  expect(await result(edit(officers[1], id, { kebele: '7' }))).toBe(204);
});
