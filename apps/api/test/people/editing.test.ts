import pg from 'pg';
import { expect } from 'vitest';
import { auditEntries, untilWaiting, whileChangesWait } from '../support/audit.ts';
import type { TestClient } from '../support/client.ts';
import { decide, move, signInAsHrHead } from '../support/decisions.ts';
import { edit, historyOf, item, openDetails } from '../support/editing.ts';
import { guardedBy, registerWithGuardian, relationship, tie } from '../support/family.ts';
import { bornOn, HANA, register, SARA, YONAS } from '../support/people.ts';
import { queryAsOwner } from '../support/postgres.ts';
import { test } from '../support/test.ts';
import { CHILDREN, signInWith } from '../support/users.ts';

const result = async (request: ReturnType<TestClient['get']>) => {
  const { status, body } = await request;
  return status === 204 ? status : [status, body.code];
};
const profile = async (browser: TestClient, id: string) =>
  (await browser.get(`/api/people/${id}`)).body;

test('every detail can be corrected, and the past values stay with who changed them and why', async ({
  system,
}) => {
  const officer = await signInWith(system, { role: 'hr_officer' });
  const id = await register(officer, {
    ...YONAS,
    contact: {
      phones: ['0911 23 45 67'],
      address: { subCity: 'Bole' },
      emergencyContact: { name: 'Sara Girma', phone: '0933000001' },
    },
    work: { occupationId: await item(officer, 'occupations', 'Teacher'), skillIds: [] },
  });
  const before = (await officer.get(`/api/people/${id}/details`)).body;
  const changes = {
    givenName: 'Yohannes',
    fatherName: 'Tesfay',
    grandfatherName: 'Bekelle',
    gender: 'female',
    birthDate: { date: '2006-09-11', precision: 'day' },
    baptismalName: 'Kidane Mariam',
    placeOfBirth: 'Adama',
    phones: ['+251911000001', '+251911000002'],
    subCity: 'Arada',
    woreda: '3',
    kebele: '7',
    houseNumber: '12/A',
    landmark: 'Near the post office',
    emergencyContact: { name: 'Sara Wolde', phone: '+251933000002' },
    educationLevelId: await item(officer, 'education_levels', 'Primary school'),
    fieldOfStudy: 'History',
    occupationId: await item(officer, 'occupations', 'Driver'),
    employmentId: await item(officer, 'employment', 'Employed'),
    skillIds: [await item(officer, 'skills', 'Voice')],
  };
  // Whatever can be read can be changed, so a new detail cannot be forgotten here.
  expect(Object.keys(before.details).sort()).toEqual(Object.keys(changes).sort());
  system.clock.set('2026-12-21T07:30:00Z');

  expect(await result(edit(officer, id, changes, 'The paper form was read wrongly'))).toBe(204);

  const { version, details: after } = (await officer.get(`/api/people/${id}/details`)).body;
  expect(after).toEqual(changes);
  expect(version).toBeGreaterThan(before.version);
  const shown = await profile(officer, id);
  expect(shown).toMatchObject({ givenName: 'Yohannes', isLearner: true });
  expect(shown.personal.birthDate).toEqual(changes.birthDate);
  expect(shown.contact.address.houseNumber).toBe('12/A');
  expect(shown.work.skillIds).toEqual(changes.skillIds);

  const [entry, ...others] = await historyOf(officer, id);
  expect(others).toEqual([]);
  expect(entry).toMatchObject({
    changedAt: '2026-12-21T07:30:00.000Z',
    username: (await officer.get('/api/session')).body.user.username,
    reason: 'The paper form was read wrongly',
  });
  const recorded = [...entry.names, ...entry.personal].map(
    ({ field, old, new: now }: { field: string; old: unknown; new: unknown }) => [
      field,
      { old, now },
    ],
  );
  expect(Object.fromEntries(recorded)).toEqual(
    Object.fromEntries(
      Object.entries(changes).map(([field, now]) => [field, { old: before.details[field], now }]),
    ),
  );
});

test('a reason is needed to change or clear something, not to fill in what is missing', async ({
  system,
}) => {
  const officer = await signInWith(system, { role: 'records_officer' });
  const id = await register(officer, YONAS);
  const [voice, law] = [
    await item(officer, 'skills', 'Voice'),
    await item(officer, 'skills', 'Law'),
  ];
  const phone = '+251911234567';
  const attempt = (changes: object) => result(edit(officer, id, changes, null));
  const refused = [400, 'editing.reason_needed'];

  expect(await attempt({ placeOfBirth: 'Adama', skillIds: [law] })).toBe(204);
  expect(await attempt({ phones: [phone, '0922 00 00 02'], skillIds: [voice, law] })).toBe(204);
  expect(await attempt({ emergencyContact: { name: 'Sara', phone: '0933000001' } })).toBe(204);

  for (const changes of [
    { givenName: 'Yohannes' },
    { placeOfBirth: 'Gondar' },
    { placeOfBirth: null },
    { birthDate: { date: '2007-09-12', precision: 'year' } },
    // The first phone is the one to call.
    { phones: ['0922 00 00 02', phone] },
    { phones: [phone] },
    { skillIds: [voice] },
    { emergencyContact: null },
    // One detail that needs it is enough.
    { kebele: '7', placeOfBirth: 'Gondar' },
  ]) {
    expect(await attempt(changes), JSON.stringify(changes)).toEqual(refused);
  }
  const { version } = (await officer.get(`/api/people/${id}/details`)).body;
  for (const reason of ['', '   ', 'x'.repeat(301)]) {
    const change = { version, reason, changes: { placeOfBirth: 'Gondar' } };
    expect((await officer.patch(`/api/people/${id}/details`, change)).status).toBe(400);
  }

  expect(await historyOf(officer, id)).toHaveLength(3);
  expect((await profile(officer, id)).personal.placeOfBirth).toBe('Adama');
});

test('saving what is there already changes nothing and leaves no trace', async ({ system }) => {
  const officer = await signInWith(system, { role: 'records_officer' });
  const id = await register(officer, YONAS);
  const { version, details } = (await officer.get(`/api/people/${id}/details`)).body;

  expect(await result(edit(officer, id, { ...details, phones: ['0911 234 567'] }, null))).toBe(204);

  expect((await officer.get(`/api/people/${id}/details`)).body.version).toBe(version);
  expect(await historyOf(officer, id)).toEqual([]);
  expect(await auditEntries(system, 'people.details_changed')).toEqual([]);
});

test('what cannot be right is refused, and nothing is saved', async ({ system }) => {
  const officer = await signInWith(system, { role: 'records_officer' });
  const id = await register(officer, YONAS);
  const before = await profile(officer, id);

  for (const [changes, code] of [
    [{ givenName: null }, 'app.invalid_request'],
    [{ givenName: '' }, 'app.invalid_request'],
    [{ phones: ['12'] }, 'app.invalid_request'],
    [{ gender: null }, 'editing.still_needed'],
    [{ birthDate: null }, 'editing.still_needed'],
    [{ phones: [] }, 'family.phone_missing'],
    [{ birthDate: { date: '2028-01-01', precision: 'day' } }, 'people.birth_date_in_future'],
    [{ occupationId: crypto.randomUUID() }, 'settings.item_not_offered'],
    [{ occupationId: await item(officer, 'skills', 'Law') }, 'settings.item_not_offered'],
    [{ skillIds: [crypto.randomUUID()] }, 'settings.item_not_offered'],
  ] as const) {
    // With another change beside it, which must not be saved either.
    const both = { kebele: '7', ...changes };
    expect(await result(edit(officer, id, both)), JSON.stringify(changes)).toEqual([400, code]);
  }

  expect(await profile(officer, id)).toEqual(before);
  expect(await historyOf(officer, id)).toEqual([]);
});

test('a birth date of this year, of which only the year is known, is stored as today', async ({
  system,
}) => {
  const officer = await signInWith(system, { role: 'records_officer' });
  const id = await register(officer, HANA);

  // 2019 E.C., whose estimated middle is in March 2027.
  await edit(officer, id, { birthDate: { date: '2027-03-10', precision: 'year' } });

  const { personal } = await profile(officer, id);
  expect(personal.birthDate).toEqual({ date: '2026-12-20', precision: 'year' });
});

test('an item that was retired since can stay, but not be chosen', async ({ system }) => {
  const administrator = await system.signInAsAdministrator();
  const officer = await signInWith(system, { role: 'hr_officer' });
  const [voice, law] = [
    await item(officer, 'skills', 'Voice'),
    await item(officer, 'skills', 'Law'),
  ];
  const driver = await item(officer, 'occupations', 'Driver');
  const id = await register(officer, { ...YONAS, work: { occupationId: driver, skillIds: [law] } });
  const other = await register(officer, { ...YONAS, givenName: 'Abel' });
  await administrator.patch(`/api/lists/occupations/items/${driver}`, { retired: true });
  await administrator.patch(`/api/lists/skills/items/${law}`, { retired: true });

  const changes = { occupationId: driver, skillIds: [law, voice], fieldOfStudy: 'Law' };
  expect(await result(edit(officer, id, changes))).toBe(204);
  expect(await result(edit(officer, other, changes))).toEqual([400, 'settings.item_not_offered']);
});

test('the audit log has an entry for each save, without the values or the reason', async ({
  system,
}) => {
  const officer = await signInWith(system, { role: 'records_officer' });
  const id = await register(officer, YONAS);

  await edit(
    officer,
    id,
    {
      givenName: 'Yohannes',
      birthDate: { date: '2006-03-10', precision: 'year' },
      phones: ['0922000002'],
    },
    'His sister Marta told us',
  );

  const [entry, ...others] = await auditEntries(system, 'people.details_changed');
  expect(others).toEqual([]);
  expect(entry).toMatchObject({
    actor_id: (await officer.get('/api/session')).body.user.id,
    record_type: 'people.person',
    record_id: id,
    person_id: id,
    changes: {
      givenName: { sensitive: true },
      birthDate: { sensitive: true },
      birthDatePrecision: { sensitive: true },
      phones: { sensitive: true },
    },
    details: {},
  });
  expect(Object.keys(entry!.changes)).toHaveLength(4);
  const log = JSON.stringify(await auditEntries(system));
  for (const secret of ['Yohannes', '922000002', 'Marta', '2006'])
    expect(log).not.toContain(secret);
});

test('of two people who edit the same record, the later one is told and overwrites nothing', async ({
  system,
}) => {
  const first = await signInWith(system, { role: 'records_officer' });
  const second = await signInWith(system, { role: 'hr_officer' });
  const id = await register(first, YONAS);
  const [saveFirst, saveSecond] = [await openDetails(first, id), await openDetails(second, id)];

  // At the same moment.
  const results = await whileChangesWait(system, 2, (waiting) => [
    result(saveFirst({ kebele: '1' })),
    waiting(1).then(() => result(saveSecond({ kebele: '2' }))),
  ]);
  expect(results).toEqual([204, [409, 'editing.changed_meanwhile']]);
  // And any time later, also with a detail that the other did not touch.
  expect(await result(saveSecond({ woreda: '5' }))).toEqual([409, 'editing.changed_meanwhile']);

  expect((await profile(first, id)).contact.address).toMatchObject({ kebele: '1', woreda: null });
  expect(await historyOf(first, id)).toHaveLength(1);
  // Having read the record again, they can save.
  expect(await result(edit(second, id, { woreda: '5' }))).toBe(204);
});

test('a change to a birth date or phone never leaves a child without a guardian or a phone', async ({
  system,
}) => {
  const officer = await signInWith(system, { role: 'records_officer' });
  const yonas = await register(officer, YONAS);
  const child = { ...HANA, contact: { phones: [] } };
  const { child: hana, guardian: sara } = await registerWithGuardian(officer, child);

  const asChild = { birthDate: { date: '2012-01-01', precision: 'day' } };
  expect(await result(edit(officer, yonas, asChild))).toEqual([400, 'family.guardian_required']);
  // Hana has no phone of her own.
  expect(await result(edit(officer, sara, { phones: [] }))).toEqual([
    400,
    'family.phone_of_guardian',
  ]);
  expect(await result(edit(officer, sara, { phones: ['0944000001'] }))).toBe(204);
  expect(await result(edit(officer, hana, { phones: ['0955000001'] }, null))).toBe(204);
  expect(await result(edit(officer, sara, { phones: [] }))).toBe(204);
  expect(await result(edit(officer, hana, { phones: [] }))).toEqual([400, 'family.phone_missing']);
  // A name can be corrected whatever else is wrong with the record.
  await queryAsOwner(
    system.database,
    `UPDATE people.person SET phones = '{}' WHERE id = '${hana}'`,
  );
  expect(await result(edit(officer, hana, { givenName: 'Hanna' }))).toBe(204);
});

test('a child and the guardian cannot both lose their phone at the same moment', async ({
  system,
}) => {
  const officer = await signInWith(system, { role: 'records_officer' });
  const { child, guardian } = await registerWithGuardian(officer, HANA);
  const [saveChild, saveGuardian] = [
    await openDetails(officer, child),
    await openDetails(officer, guardian),
  ];

  const results = await whileChangesWait(system, 2, (waiting) => [
    result(saveChild({ phones: [] })),
    waiting(1).then(() => result(saveGuardian({ phones: [] }))),
  ]);

  expect(results).toEqual([204, [400, 'family.phone_of_guardian']]);
});

test('an edit that meets a new relative does not hold up whoever has locked them', async ({
  system,
}) => {
  const officer = await signInWith(system, { role: 'records_officer' });
  // Locks are taken in the order of the ids, so the relative must come before the person.
  const [relative, id] = [
    await register(officer, YONAS),
    await register(officer, { ...YONAS, givenName: 'Abel' }),
  ].sort() as [string, string];
  const sibling = await relationship(officer, 'Sibling');
  const save = await openDetails(officer, id);
  const lock = (who: string) =>
    `SELECT id FROM people.person WHERE id = '${who}' FOR NO KEY UPDATE`;
  const others = [1, 2].map(() => new pg.Client({ connectionString: system.database.ownerUrl }));
  const [connecting, changing] = others as [pg.Client, pg.Client];
  for (const other of others) await other.connect();
  try {
    await connecting.query('BEGIN');
    await connecting.query(lock(id));
    const saved = result(save({ phones: ['0922000001'] }));
    await untilWaiting(connecting, 1);
    await connecting.query(
      `INSERT INTO people.family_tie
         (id, person_id, relative_id, relationship_id, is_primary_guardian, added_at)
       VALUES (gen_random_uuid(), '${id}', '${relative}', '${sibling}', false, now())`,
    );
    await changing.query('BEGIN');
    await changing.query(lock(relative));
    await connecting.query('COMMIT');
    // Now the edit finds the relative and has to wait for them, but must not keep the person.
    await untilWaiting(changing, 1);
    await changing.query("SET LOCAL lock_timeout = '3s'");
    await changing.query(lock(id));
    await changing.query('COMMIT');

    expect(await saved).toBe(204);
  } finally {
    for (const other of others) await other.end();
  }
});

test('a Section from before the corrected birth is refused', async ({ system }) => {
  const officer = await signInWith(system, { role: 'records_officer' });
  const { child } = await registerWithGuardian(officer, bornOn(HANA, '2024-03-01'));
  const head = await signInAsHrHead(system);
  system.clock.set('2026-12-30T09:00:00Z');
  await edit(officer, child, { birthDate: { date: '2026-12-28', precision: 'day' } });

  expect((await head.get(`/api/people/${child}/decisions?on=2026-12-25`)).body.sections).toEqual(
    [],
  );
  expect(await result(decide(head, child, move(CHILDREN, '2026-12-25')))).toEqual([
    400,
    'people.too_young_for_section',
  ]);
});

test('whoever is a parent or guardian on record stays an adult', async ({ system }) => {
  const officer = await signInWith(system, { role: 'records_officer' });
  const { child: hana, guardian: sara } = await registerWithGuardian(officer, HANA);
  const yonas = await register(officer, YONAS);
  const abel = await register(officer, { ...HANA, givenName: 'Abel', ...guardedBy(SARA) });
  const born = (date: string, precision = 'day') => ({ birthDate: { date, precision } });
  const refused = [400, 'family.guardian_under_18'];
  await tie(officer, hana, 'Parent', yonas);

  // The primary guardian, and a parent who is not.
  for (const id of [sara, yonas]) {
    expect(await result(edit(officer, id, born('2012-01-01')))).toEqual(refused);
    // 2001 E.C.: perhaps still 17.
    expect(await result(edit(officer, id, born('2009-03-10', 'year')))).toEqual(refused);
  }
  expect(await result(edit(officer, sara, born('1990-03-10', 'year'), null))).toBe(204);
  // A sibling may be of any age.
  await tie(officer, abel, 'Sibling', hana);
  expect(await result(edit(officer, hana, born('2014-01-01')))).toBe(204);
});

test('a guardian who becomes a child and a new tie to them cannot meet', async ({ system }) => {
  const officer = await signInWith(system, { role: 'records_officer' });
  const { child } = await registerWithGuardian(officer, HANA);
  const { child: young } = await registerWithGuardian(officer, bornOn(HANA, '2000-01-01'));
  const save = await openDetails(officer, young);

  const results = await whileChangesWait(system, 2, (waiting) => [
    result(save({ birthDate: { date: '2014-01-01', precision: 'day' } })),
    waiting(1).then(() => result(tie(officer, child, 'Guardian', young))),
  ]);

  expect(results).toEqual([204, [400, 'family.guardian_too_young']]);
});

test('Records and HR Officers edit, within their Section, and nobody else', async ({ system }) => {
  const records = await signInWith(system, { role: 'records_officer' });
  const hana = await register(records, HANA);
  const yonas = await register(records, YONAS);
  const { version } = (await records.get(`/api/people/${hana}/details`)).body;
  const change = { version, changes: { kebele: '7' } };
  const refused = [403, 'app.no_access'];
  const attempts = async (browser: TestClient, id: string) => [
    await result(browser.patch(`/api/people/${id}/details`, change)),
    (await browser.get(`/api/people/${id}/details`)).status,
  ];

  for (const role of [
    'system_administrator',
    'hr_head',
    'attendance_operator',
    'auditor',
  ] as const) {
    expect(await attempts(await signInWith(system, { role }), hana), role).toEqual([refused, 403]);
  }
  const head = await signInWith(system, { role: 'section_head', sectionId: CHILDREN });
  expect(await attempts(head, hana)).toEqual([refused, 403]);
  expect((await system.client().patch(`/api/people/${hana}/details`, change)).status).toBe(401);
  expect(await historyOf(records, hana)).toEqual([]);

  const ofChildren = await signInWith(system, { role: 'hr_officer', sectionId: CHILDREN });
  expect(await attempts(ofChildren, yonas)).toEqual([refused, 403]);
  expect(await attempts(ofChildren, crypto.randomUUID())).toEqual([refused, 403]);
  expect(await attempts(ofChildren, hana)).toEqual([204, 200]);
  const unknown = `/api/people/${crypto.randomUUID()}/details`;
  expect(await result(records.patch(unknown, change))).toEqual([404, 'people.person_not_found']);
});

test('opening the details of a child to edit them is logged like any other view', async ({
  system,
}) => {
  const officer = await signInWith(system, { role: 'records_officer' });
  const { child, guardian } = await registerWithGuardian(officer, HANA);
  const views = async () => [
    (await auditEntries(system, 'people.child_details_viewed')).length,
    (await auditEntries(system, 'family.guardian_viewed')).length,
  ];
  const before = await views();

  await officer.get(`/api/people/${child}/details`);
  expect(await views()).toEqual([before[0]! + 1, before[1]!]);
  await officer.get(`/api/people/${guardian}/details`);
  expect(await views()).toEqual([before[0]! + 1, before[1]! + 1]);
});
