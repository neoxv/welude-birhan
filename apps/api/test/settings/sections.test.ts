import pg from 'pg';
import { describe, expect } from 'vitest';
import { auditEntries, whileChangesWait } from '../support/audit.ts';
import { queryAsOwner } from '../support/postgres.ts';
import { agesToday, bands, SECTIONS, YOUTH_TO_35 } from '../support/settings.ts';
import { test } from '../support/test.ts';
import { CHILDREN, signInWith, YOUTH } from '../support/users.ts';

test('the school starts with five Sections, which every signed-in user can read', async ({
  system,
}) => {
  const operator = await signInWith(system, { role: 'attendance_operator' });

  const { status, body } = await operator.get('/api/sections');

  expect(status).toBe(200);
  expect(
    body.items.map(({ name, letter, minAge, maxAge }: Record<string, unknown>) => [
      ...[name, letter, minAge, maxAge],
    ]),
  ).toEqual([
    ['Children', 'C', 4, 10],
    ['Juniors', 'J', 11, 14],
    ['Intermediates', 'I', 15, 18],
    ['Youth', 'Y', 19, 30],
    ['Adults', 'A', 31, null],
  ]);
  expect((await system.client().get('/api/sections')).status).toBe(401);
});

describe('the name and letter of a Section', () => {
  test('can be changed, and the change is logged', async ({ system }) => {
    const almaz = await system.signInAsAdministrator();

    const changed = await almaz.patch(`/api/sections/${YOUTH}`, {
      name: ' Young people ',
      letter: 'p',
    });
    await almaz.patch(`/api/sections/${YOUTH}`, { letter: 'P' });

    expect(changed.status).toBe(200);
    expect(changed.body).toMatchObject({ id: YOUTH, name: 'Young people', letter: 'P' });
    expect((await almaz.get('/api/sections')).body.items).toContainEqual(changed.body);
    const entries = await auditEntries(system, 'settings.section_changed');
    expect(entries).toHaveLength(1);
    expect(entries[0]).toMatchObject({
      actor_username: 'almaz',
      record_type: 'settings.section',
      record_id: YOUTH,
      changes: {
        name: { old: 'Youth', new: 'Young people' },
        letter: { old: 'Y', new: 'P' },
      },
    });
  });

  test('cannot be those of another Section', async ({ system }) => {
    const almaz = await system.signInAsAdministrator();

    const letter = await almaz.patch(`/api/sections/${YOUTH}`, { letter: 'A' });
    const name = await almaz.patch(`/api/sections/${YOUTH}`, { name: 'adults' });

    expect([letter.status, letter.body.code]).toEqual([409, 'settings.letter_taken']);
    expect([name.status, name.body.code]).toEqual([409, 'settings.name_taken']);
  });

  test('must be a name in English and one letter', async ({ system }) => {
    const almaz = await system.signInAsAdministrator();
    const amharic = String.fromCodePoint(0x12c8, 0x1323, 0x1275);

    for (const change of [
      { name: '' },
      { name: amharic },
      { letter: '' },
      { letter: 'YY' },
      { letter: '1' },
      { letter: String.fromCodePoint(0x12c8) },
    ]) {
      const { status, body } = await almaz.patch(`/api/sections/${YOUTH}`, change);
      expect([status, body.code]).toEqual([400, 'app.invalid_request']);
    }
    const nowhere = await almaz.patch('/api/sections/00000000-0000-4000-8000-000000000000', {
      letter: 'Z',
    });
    expect([nowhere.status, nowhere.body.code]).toEqual([404, 'settings.section_not_found']);
  });
});

describe('age bands', () => {
  test('apply from the first day chosen, in the time of Addis Ababa', async ({ system }) => {
    const almaz = await system.signInAsAdministrator();
    const planned = { startsOn: '2027-01-10', bands: YOUTH_TO_35 };

    const { status, body } = await almaz.post('/api/sections/age-bands', planned);

    expect(status).toBe(201);
    expect(body).toEqual(planned);
    system.clock.set('2027-01-09T20:59:59Z');
    expect(await agesToday(almaz)).toMatchObject({ Youth: '19-30', Adults: '31+' });
    system.clock.set('2027-01-09T21:00:00Z');
    expect(await agesToday(almaz)).toEqual({
      ...{ Children: '4-10', Juniors: '11-14', Intermediates: '15-18' },
      ...{ Youth: '19-35', Adults: '36+' },
    });
    const { items } = (await almaz.get('/api/sections/age-bands')).body;
    expect(items).toEqual([
      { startsOn: null, bands: bands([4, 10], [11, 14], [15, 18], [19, 30], [31, null]) },
      planned,
    ]);
  });

  test('can change today, but not in the past', async ({ system }) => {
    const almaz = await system.signInAsAdministrator();
    const from = (startsOn: string) =>
      almaz.post('/api/sections/age-bands', { startsOn, bands: YOUTH_TO_35 });

    const past = await from('2026-12-19');
    expect([past.status, past.body.code]).toEqual([400, 'settings.age_bands_in_past']);
    expect((await from('2026-12-20')).status).toBe(201);
    expect(await agesToday(almaz)).toMatchObject({ Youth: '19-35' });
  });

  test.for([
    ['overlap', 'age_bands_overlap', bands([4, 11], [11, 14], [15, 18], [19, 30], [31, null])],
    [
      'overlap at the top',
      'age_bands_overlap',
      bands([4, 10], [11, 14], [15, 18], [19, null], [31, null]),
    ],
    ['have a gap', 'age_bands_gap', bands([4, 9], [11, 14], [15, 18], [19, 30], [31, null])],
    [
      'end before the oldest',
      'age_bands_gap',
      bands([4, 10], [11, 14], [15, 18], [19, 30], [31, 90]),
    ],
    [
      'end before they begin',
      'age_bands_reversed',
      bands([4, 10], [14, 11], [15, 18], [19, 30], [31, null]),
    ],
    ['leave a Section out', 'age_bands_incomplete', YOUTH_TO_35.slice(1)],
    ['name a Section twice', 'age_bands_incomplete', [...YOUTH_TO_35.slice(1), YOUTH_TO_35[1]!]],
    [
      'are as before',
      'age_bands_unchanged',
      bands([4, 10], [11, 14], [15, 18], [19, 30], [31, null]),
    ],
  ] as const)('are refused if they %s', async ([, reason, refused], { system }) => {
    const almaz = await system.signInAsAdministrator();

    const { status, body } = await almaz.post('/api/sections/age-bands', {
      startsOn: '2027-01-10',
      bands: refused,
    });

    expect([status, body.code]).toEqual([400, `settings.${reason}`]);
    expect((await almaz.get('/api/sections/age-bands')).body.items).toHaveLength(1);
  });

  test('may move to other Sections, in any order', async ({ system }) => {
    const almaz = await system.signInAsAdministrator();
    const reversed = bands([31, null], [19, 30], [15, 18], [11, 14], [4, 10]);

    await almaz.post('/api/sections/age-bands', { startsOn: '2026-12-20', bands: reversed });

    expect(Object.keys(await agesToday(almaz))).toEqual([
      ...['Adults', 'Youth', 'Intermediates', 'Juniors', 'Children'],
    ]);
  });

  test('planned for the same day by two administrators at once are saved once', async ({
    system,
  }) => {
    const almaz = await system.signInAsAdministrator();
    const bekele = await signInWith(system, { role: 'system_administrator' });
    const others = bands([4, 10], [11, 14], [15, 18], [19, 40], [41, null]);
    const startsOn = '2027-01-10';

    const answers = await whileChangesWait(system, 2, () => [
      almaz.post('/api/sections/age-bands', { startsOn, bands: YOUTH_TO_35 }),
      bekele.post('/api/sections/age-bands', { startsOn, bands: others }),
    ]);

    expect(answers.map(({ status }) => status).sort()).toEqual([201, 409]);
    const refused = answers.find(({ status }) => status === 409);
    expect(refused?.body.code).toBe('settings.age_bands_day_taken');
    expect((await almaz.get('/api/sections/age-bands')).body.items).toHaveLength(2);
  });

  test('that are planned can be withdrawn, and those in use cannot', async ({ system }) => {
    const almaz = await system.signInAsAdministrator();
    for (const startsOn of ['2027-01-10', '2026-12-20']) {
      const youngest = startsOn === '2026-12-20' ? 5 : 4;
      await almaz.post('/api/sections/age-bands', {
        startsOn,
        bands: bands([youngest, 10], [11, 14], [15, 18], [19, 35], [36, null]),
      });
    }
    const withdraw = (day: string) => almaz.delete(`/api/sections/age-bands/${day}`);

    expect((await withdraw('2027-01-10')).status).toBe(204);
    const again = await withdraw('2027-01-10');
    expect([again.status, again.body.code]).toEqual([404, 'settings.age_bands_not_found']);
    system.clock.advance({ days: 1 });
    const used = await withdraw('2026-12-20');
    expect([used.status, used.body.code]).toEqual([409, 'settings.age_bands_in_use']);
    expect(await agesToday(almaz)).toMatchObject({ Children: '5-10' });
  });

  test('are logged for each Section that they change', async ({ system }) => {
    const almaz = await system.signInAsAdministrator();

    await almaz.post('/api/sections/age-bands', { startsOn: '2027-01-10', bands: YOUTH_TO_35 });
    await almaz.delete('/api/sections/age-bands/2027-01-10');

    const [youth, adults] = [SECTIONS[3], SECTIONS[4]];
    const details = { startsOn: '2027-01-10' };
    const planned = await auditEntries(system, 'settings.age_band_planned');
    expect(planned).toHaveLength(2);
    expect(planned).toMatchObject([
      { record_id: youth, changes: { maxAge: { old: 30, new: 35 } }, details },
      { record_id: adults, changes: { minAge: { old: 31, new: 36 } }, details },
    ]);
    expect(await auditEntries(system, 'settings.age_band_withdrawn')).toMatchObject([
      { record_id: youth, changes: { maxAge: { old: 35, new: 30 } }, details },
      { record_id: adults, changes: { minAge: { old: 36, new: 31 } }, details },
    ]);
  });

  test('that overlap are refused by the database itself', async ({ system }) => {
    const insert = (sectionId: string, minAge: number, startsOn: string) =>
      `INSERT INTO settings.age_band (starts_on, section_id, min_age, max_age)
       VALUES ('${startsOn}', '${sectionId}', ${minAge}, ${minAge + 10})`;

    await queryAsOwner(system.database, insert(YOUTH, 19, '2027-01-10'));
    await expect(
      queryAsOwner(system.database, insert(CHILDREN, 29, '2027-01-10')),
    ).rejects.toMatchObject({ code: '23P01', constraint: 'age_band_overlap' });
    await queryAsOwner(system.database, insert(CHILDREN, 29, '2027-01-11'));

    // Two changes at once, neither of which can see the other.
    const [one, two] = [1, 2].map(
      () => new pg.Client({ connectionString: system.database.applicationUrl }),
    ) as [pg.Client, pg.Client];
    await Promise.all([one.connect(), two.connect()]);
    await Promise.all([one.query('BEGIN'), two.query('BEGIN')]);
    await one.query(insert(YOUTH, 19, '2027-02-01'));
    const second = two.query(insert(CHILDREN, 25, '2027-02-01')).catch((error: unknown) => error);
    await one.query('COMMIT');
    expect(await second).toMatchObject({ code: '23P01', constraint: 'age_band_overlap' });
    await Promise.all([one.end(), two.end()]);
  });
});

test('only a System Administrator can change Sections', async ({ system }) => {
  const others = await signInWith(
    system,
    { role: 'records_officer' },
    { role: 'hr_officer' },
    { role: 'hr_head' },
    { role: 'attendance_operator' },
    { role: 'section_head', sectionId: YOUTH },
    { role: 'auditor' },
  );

  for (const { status, body } of [
    await others.patch(`/api/sections/${YOUTH}`, { letter: 'P' }),
    await others.get('/api/sections/age-bands'),
    await others.post('/api/sections/age-bands', { startsOn: '2027-01-10', bands: YOUTH_TO_35 }),
    await others.delete('/api/sections/age-bands/2027-01-10'),
  ]) {
    expect([status, body.code]).toEqual([403, 'app.no_access']);
  }
  expect((await others.get('/api/sections')).status).toBe(200);
});
