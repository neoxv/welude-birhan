import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import type { TestClient } from '../support/client.ts';
import { ExampleImportModule } from '../support/example-import.ts';
import {
  CHILD_FORM,
  fileForm,
  FIRST_SEMESTER,
  HONORARY_FORM,
  membershipOf,
  PERMANENT_FORM,
  registerMember,
  standingOf,
  TRANSFER,
} from '../support/membership.ts';
import { bornOn, HANA, moveToSection, register, SARA, YONAS } from '../support/people.ts';
import { queryAsOwner } from '../support/postgres.ts';
import { ADULTS } from '../support/settings.ts';
import { startTestSystem, type TestSystem } from '../support/system.ts';
import { CHILDREN, signInWith, YOUTH } from '../support/users.ts';

let system: TestSystem;
let officer: TestClient;
beforeEach(async () => {
  system = await startTestSystem({ modules: [ExampleImportModule] });
  officer = await signInWith(system, { role: 'records_officer' });
});
afterEach(() => system.stop());

const FORMAT = '/api/settings/member-number-format';
const numberOf = async (person: object, form: object) =>
  (await registerMember(officer, person, form)).memberNumber;
/** Names for 160 people of whom no two are alike, so that nobody is asked about duplicates. */
const differentNames = (index: number) => ({
  givenName: 'Abebe Dawit Genet Hiwot Kidist Lemma Marta Rahel Samuel Yonas'.split(' ')[index % 10],
  fatherName: (
    'Bekele Berhanu Desta Fikre Girma Mulugeta Nigussie Solomon ' +
    'Tadesse Tewodros Tsegaye Worku Yosef Zenebe Eyob Mekonnen'
  ).split(' ')[Math.floor(index / 10)],
});
/** As if this many numbers had been issued. */
const issued = (letter: string, year: number, count: number) =>
  queryAsOwner(
    system.database,
    `INSERT INTO membership.number_sequence VALUES ('${letter}', ${year}, ${count})
     ON CONFLICT (letter, year) DO UPDATE SET last_issued = ${count}`,
  );

describe('what a number says', () => {
  test('the letter is that of the Section, and each has a sequence of its own', async () => {
    const born = (date: string) => bornOn(HANA, date);
    expect([
      await numberOf(born('2016-10-01'), CHILD_FORM),
      await numberOf(born('2013-10-01'), CHILD_FORM),
      await numberOf(born('2010-10-01'), CHILD_FORM),
      await numberOf(born('2000-10-01'), FIRST_SEMESTER),
      await numberOf(born('1980-10-01'), FIRST_SEMESTER),
      await numberOf(born('1981-10-01'), FIRST_SEMESTER),
    ]).toEqual(['C190001', 'J190001', 'I190001', 'Y190001', 'A190001', 'A190002']);
  });

  test('it never changes, although the Section and its letter do', async () => {
    const { id } = await registerMember(officer, YONAS, FIRST_SEMESTER);
    await moveToSection(system, id, ADULTS, '2026-12-20');
    const almaz = await system.signInAsAdministrator();
    await almaz.patch(`/api/sections/${YOUTH}`, { letter: 'W' });

    expect((await standingOf(officer, id)).memberNumber).toBe('Y190001');
    expect(await numberOf(YONAS, FIRST_SEMESTER)).toBe('W190001');
    // A letter that another Section had goes on where it was, so no number is issued twice.
    await almaz.patch(`/api/sections/${CHILDREN}`, { letter: 'Y' });
    expect(await numberOf(HANA, CHILD_FORM)).toBe('Y190002');
  });

  test('the year is the Ethiopian one, which begins at midnight in Addis Ababa', async () => {
    // The last minute of 6 Pagume 2019, and the first of 1 Meskerem 2020.
    system.clock.set('2027-09-11T20:59:00Z');
    expect(await numberOf(HANA, CHILD_FORM)).toBe('C190001');
    system.clock.set('2027-09-11T21:00:00Z');
    expect(await numberOf(HANA, CHILD_FORM)).toBe('C200001');
  });
});

describe('an import', () => {
  const commit = (rows: [personId: string, joinedOn: string, form: object][]) =>
    officer.post('/api/example-import', {
      rows: rows.map(([personId, joinedOn, form]) => ({ personId, joinedOn, form })),
    });

  test('gives numbers of the year in which people joined', async () => {
    const [yonas, sara, abel] = [
      await register(officer, bornOn(YONAS, '1985-01-01')),
      await register(officer, bornOn(YONAS, '1985-01-01')),
      await register(officer, bornOn(YONAS, '1985-01-01')),
    ];

    const { status, body } = await commit([
      [yonas, '2015-01-10', { ...FIRST_SEMESTER, completionVerified: false }],
      [sara, '1999-09-11', TRANSFER],
      [abel, '1999-09-12', HONORARY_FORM],
    ]);

    expect(status).toBe(201);
    // 2 Tir 2007, 6 Pagume 1991 and 1 Meskerem 1992.
    expect(body.items.map((item: { memberNumber: string }) => item.memberNumber)).toEqual([
      'A070001',
      'A910001',
      'A920001',
    ]);
    expect((await membershipOf(officer, yonas)).membership).toMatchObject({
      joinedOn: '2015-01-10',
      categorySince: '2015-01-10',
      forms: [{ completionVerified: false, filedOn: '2015-01-10' }],
    });
    // The three months are long over, and the Permanent Form is still to come.
    expect((await membershipOf(officer, sara)).membership).toMatchObject({
      status: 'probation',
      probationEndsOn: '1999-12-09',
    });
  });

  test('two years a century apart never give the same number', async () => {
    const people = [
      await register(officer, bornOn(YONAS, '1905-01-01')),
      await register(officer, bornOn(YONAS, '1905-01-01')),
    ];
    const { body } = await commit([
      [people[0]!, '1926-12-20', HONORARY_FORM],
      [people[1]!, '2026-12-20', HONORARY_FORM],
    ]);
    expect(body.items).toEqual([{ memberNumber: 'A190001' }, { memberNumber: 'A190002' }]);
  });

  test('refuses a day after today, or before someone was old enough', async () => {
    const yonas = await register(officer, YONAS);
    for (const [day, code] of [
      ['2026-12-21', 'membership.joined_in_future'],
      ['2010-01-01', 'membership.too_young'],
      ['2000-01-01', 'membership.too_young'],
    ] as const) {
      const { status, body } = await commit([[yonas, day, HONORARY_FORM]]);
      expect([status, body.code]).toEqual([400, code]);
    }
  });

  test('refuses a Permanent Form from before the Member joined or became what they are', async () => {
    const yonas = await register(officer, bornOn(YONAS, '1985-01-01'));
    expect((await commit([[yonas, '2015-01-10', FIRST_SEMESTER]])).status).toBe(201);

    const { status, body } = await commit([[yonas, '2015-01-09', PERMANENT_FORM]]);

    expect([status, body.code]).toEqual([400, 'membership.before_joining']);
    expect((await membershipOf(officer, yonas)).membership).toMatchObject({
      category: 'candidate',
      categorySince: '2015-01-10',
    });
    // On the day itself or later, it is accepted.
    expect((await commit([[yonas, '2017-09-11', PERMANENT_FORM]])).status).toBe(201);
    expect((await membershipOf(officer, yonas)).membership).toMatchObject({
      category: 'regular',
      categorySince: '2017-09-11',
      status: 'active',
      statusSince: '2017-09-11',
    });
  });

  test('that fails leaves no Member and uses no number', async () => {
    const [yonas, abel] = [await register(officer, YONAS), await register(officer, YONAS)];
    expect(
      (
        await commit([
          [yonas, '2026-12-20', HONORARY_FORM],
          [abel, '2026-12-20', CHILD_FORM],
        ])
      ).status,
    ).toBe(400);

    expect((await standingOf(officer, yonas)).isLearner).toBe(true);
    expect(await fileForm(officer, yonas, HONORARY_FORM)).toBe('Y190001');
  });
});

describe('issuing', () => {
  test('many simultaneous registrations all receive different numbers', async () => {
    const [children, adults] = [40, 40];
    const numbers = await Promise.all([
      ...Array.from({ length: children }, (_, index) => {
        const relative = { kind: 'new', ...SARA, ...differentNames(index + 100) };
        const child = { ...HANA, ...differentNames(index), family: { guardian: { relative } } };
        return numberOf(child, CHILD_FORM);
      }),
      ...Array.from({ length: adults }, (_, index) =>
        numberOf({ ...YONAS, ...differentNames(index + 50) }, FIRST_SEMESTER),
      ),
    ]);

    const expected = (letter: string, count: number) =>
      Array.from(
        { length: count },
        (_, index) => `${letter}19${String(index + 1).padStart(4, '0')}`,
      );
    expect(numbers.sort()).toEqual([...expected('C', children), ...expected('Y', adults)]);
  });

  test('a full sequence is refused with a clear error, until numbers may be longer', async () => {
    await issued('C', 19, 9998);
    const hana = await register(officer, HANA);
    expect(await numberOf(HANA, CHILD_FORM)).toBe('C199999');

    for (let attempt = 0; attempt < 2; attempt++) {
      const { status, body } = await officer.post(`/api/people/${hana}/forms`, CHILD_FORM);
      expect([status, body.code]).toEqual([409, 'membership.numbers_used_up']);
    }
    expect((await standingOf(officer, hana)).isLearner).toBe(true);
    // Other Sections and years have their own.
    expect(await numberOf(YONAS, FIRST_SEMESTER)).toBe('Y190001');

    const almaz = await system.signInAsAdministrator();
    expect((await almaz.patch(FORMAT, { sequenceDigits: 5 })).status).toBe(200);
    expect(await fileForm(officer, hana, CHILD_FORM)).toBe('C1910000');
  });
});

describe('the format', () => {
  test('starts as in the spec, and a change affects future numbers only', async () => {
    const almaz = await system.signInAsAdministrator();
    expect((await almaz.get(FORMAT)).body).toEqual({ separator: 'none', sequenceDigits: 4 });
    const first = await registerMember(officer, HANA, CHILD_FORM);

    const { status, body } = await almaz.patch(FORMAT, { separator: 'hyphen', sequenceDigits: 6 });

    expect([status, body]).toEqual([200, { separator: 'hyphen', sequenceDigits: 6 }]);
    // The sequence goes on, so the numbers differ in more than their form.
    expect(await numberOf(HANA, CHILD_FORM)).toBe('C19-000002');
    expect((await standingOf(officer, first.id)).memberNumber).toBe('C190001');
    await almaz.patch(FORMAT, { separator: 'none', sequenceDigits: 4 });
    expect(await numberOf(HANA, CHILD_FORM)).toBe('C190003');
  });

  test('a change is in the setting history', async () => {
    const almaz = await system.signInAsAdministrator();
    await almaz.patch(FORMAT, { sequenceDigits: 5 });
    await almaz.patch(FORMAT, { sequenceDigits: 5 });

    const { items } = (await almaz.get('/api/settings/history')).body;
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({
      username: 'almaz',
      action: 'settings.member_number_format_changed',
      changes: { sequenceDigits: { old: 4, new: 5 } },
    });
  });

  test('a format that could make two numbers look alike is refused', async () => {
    const almaz = await system.signInAsAdministrator();
    for (const change of [
      { sequenceDigits: 3 },
      { sequenceDigits: 7 },
      { separator: '/' },
      { separator: '' },
    ]) {
      expect((await almaz.patch(FORMAT, change)).status, JSON.stringify(change)).toBe(400);
    }
  });

  test('only a System Administrator sees and changes it', async () => {
    const others = await signInWith(
      system,
      { role: 'records_officer' },
      { role: 'hr_officer' },
      { role: 'hr_head' },
      { role: 'attendance_operator' },
      { role: 'section_head', sectionId: YOUTH },
      { role: 'auditor' },
    );
    expect((await others.get(FORMAT)).status).toBe(403);
    expect((await others.patch(FORMAT, { sequenceDigits: 6 })).status).toBe(403);
  });
});
