import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import type { TestClient } from '../support/client.ts';
import {
  CHILD_FORM,
  FIRST_SEMESTER,
  PERMANENT_FORM,
  registerMember,
  setStatus,
} from '../support/membership.ts';
import { bornOn, HANA, moveToSection, register, SARA, YONAS } from '../support/people.ts';
import { found, search } from '../support/searching.ts';
import { ADULTS, INTERMEDIATES, JUNIORS } from '../support/settings.ts';
import { startTestSystem, type TestSystem } from '../support/system.ts';
import { test as testAlone } from '../support/test.ts';
import { CHILDREN, signInWith, YOUTH } from '../support/users.ts';

const adult = (names: string, birthDate = '1990-01-01', more: object = {}) => {
  const [givenName, fatherName, grandfatherName] = names.split(', ');
  return { ...bornOn(YONAS, birthDate), ...{ givenName, fatherName, grandfatherName }, ...more };
};

describe('a search by one text', () => {
  let system: TestSystem;
  let officer: TestClient;
  let numbers: Record<string, string>;
  beforeAll(async () => {
    system = await startTestSystem();
    officer = await signInWith(system, { role: 'records_officer' });
    // Hana, whose own phone is 0922 00 00 01, and her guardian Sara with 0933 00 00 01.
    const hana = await registerMember(officer, HANA, { ...CHILD_FORM, oldPaperId: 'WB/0417' });
    const tewodros = await registerMember(
      officer,
      adult('Tewodros, Haile Mariam, Kebede', '1990-01-01', {
        contact: { phones: ['0944 55 66 77', '+44 20 7946 0000'] },
      }),
      { ...PERMANENT_FORM, oldPaperId: 'wb 0418' },
    );
    numbers = { hana: hana.memberNumber, tewodros: tewodros.memberNumber };
    const silent = { contact: { phones: ['0911 11 11 11'] } };
    await register(officer, adult('Haile, Tesfaye, Gebremariam', '1990-01-01', silent));
    await register(officer, adult('Hailu, Kebede, Tesfaye', '1990-01-01', silent));
    await register(officer, adult("Mika'el, G/Selassie, Desta", '1990-01-01', silent));
  });
  afterAll(() => system.stop());

  test.each([
    // Any of the three names, in any order, in part, and however it is spelled.
    ['hana', ['Hana']],
    ['Alemu', ['Hana']],
    ['alemu HANA', ['Hana']],
    ['Hanna Dawit', ['Hana']],
    ['tedros', ['Tewodros']],
    ['tedr', ['Tewodros']],
    ['Kebbede Theodros', ['Tewodros']],
    ['Haylemaryam', ['Tewodros']],
    ['mary', ['Haile', 'Tewodros']],
    ['tesf', ['Haile', 'Hailu']],
    ['Tesfay Hayl', ['Haile', 'Hailu']],
    ['michael', ["Mika'el"]],
    ['mika\u2019el', ["Mika'el"]],
    ['Gebre Selassie', ["Mika'el"]],
    ['gebresil', ["Mika'el"]],
    ['Gebre Maryam', ['Haile']],
    ['gebre ma', ['Haile']],
    // Every word has to be found.
    ['Hana Tesfaye', []],
    ['%%', []],
    ['..', []],
  ])('%s finds %j', async (text, names) => {
    expect((await found(officer, { text })).sort()).toEqual(names);
  });

  test('who has the name itself comes before those whose name only resembles it', async () => {
    // Tewodros is the son of a Haile Mariam. Hailu only begins in the same way.
    expect(await found(officer, { text: 'Haile' })).toEqual(['Haile', 'Tewodros']);
    expect(await found(officer, { text: 'Hail' })).toEqual(['Haile', 'Hailu', 'Tewodros']);
    expect((await found(officer, { text: 'kebed' }))[0]).toBe('Hailu');
  });

  test('a Member Number is found however it is written, and by its beginning', async () => {
    const number = numbers.hana!;
    expect(number).toBe('C190001');
    for (const text of [number, 'c190001', 'C19-0001', ' c19 0001 ', '190001', 'C19']) {
      expect(await found(officer, { text }), text).toEqual(
        text === '190001' ? ['Hana', 'Tewodros'] : ['Hana'],
      );
    }
    expect(await found(officer, { text: numbers.tewodros })).toEqual(['Tewodros']);
    expect(await found(officer, { text: 'C190002' })).toEqual([]);
  });

  test('an old paper ID is found however it is written, and by a part of it', async () => {
    for (const text of ['WB/0417', 'wb-0417', 'WB 0417', '0417']) {
      expect(await found(officer, { text }), text).toEqual(['Hana']);
    }
    expect(await found(officer, { text: 'WB/04' })).toEqual(['Hana', 'Tewodros']);
  });

  test('a phone is found however it is written, and by its last digits', async () => {
    for (const text of [
      ...['0944556677', '0944 55 66 77', '+251 944 556 677', '251944556677', '00251944556677'],
      ...['944556677', '556677', '09445', '+44 20 7946 0000', '7946 0000'],
    ]) {
      expect(await found(officer, { text }), text).toEqual(['Tewodros']);
    }
    expect(await found(officer, { text: '0944556678' })).toEqual([]);
  });

  test('a phone of the primary guardian also finds the child', async () => {
    expect((await found(officer, { text: '0933000001' })).sort()).toEqual(['Hana', 'Sara']);
  });

  test('a text that is too short, too long or not visible is refused', async () => {
    for (const text of ['h', ' h ', 'h'.repeat(101), 'ha\u0000na']) {
      expect(await found(officer, { text })).toEqual([400, 'app.invalid_request']);
    }
  });
});

describe('filters', () => {
  let system: TestSystem;
  let officer: TestClient;
  let lists: Record<string, { id: string }[]>;
  beforeAll(async () => {
    system = await startTestSystem();
    officer = await signInWith(system, { role: 'records_officer' });
    ({ lists } = (await officer.get('/api/lists')).body);
    const work = {
      educationLevelId: lists.education_levels![0]!.id,
      occupationId: lists.occupations![0]!.id,
      employmentId: lists.employment![0]!.id,
    };
    await registerMember(officer, HANA, CHILD_FORM);
    await register(officer, { ...bornOn(HANA, '2013-01-01'), givenName: 'Abel' });
    await registerMember(officer, adult('Yonas, Tesfaye, Bekele'), FIRST_SEMESTER);
    await register(officer, adult('Marta, Girma, Desta', '1985-01-01', { work }));
    const complete = await registerMember(
      officer,
      adult('Ruth, Girma, Desta', '1985-01-01', {
        personal: {
          ...{ gender: 'female', baptismalName: 'Kidane', placeOfBirth: 'Adama' },
          birthDate: { date: '1985-01-01', precision: 'day' },
        },
        contact: {
          phones: ['0911 23 45 67'],
          address: { kebele: '12' },
          emergencyContact: { name: 'Sara Girma', phone: '0933000001' },
        },
        work,
      }),
      PERMANENT_FORM,
    );
    await setStatus(system, complete.id, 'terminated', '2026-12-20');
  });
  afterAll(() => system.stop());

  test('each filter leaves those of whom it holds', async () => {
    const [level, occupation, employment] = [
      lists.education_levels![0]!.id,
      lists.occupations![0]!.id,
      lists.employment![0]!.id,
    ];
    const everyone = ['Abel', 'Hana', 'Marta', 'Ruth', 'Sara', 'Sara', 'Yonas'];
    const cases: [object, string[]][] = [
      [{}, everyone],
      [{ sectionId: CHILDREN }, ['Hana']],
      [{ sectionId: JUNIORS }, ['Abel']],
      [{ sectionId: INTERMEDIATES }, []],
      // The two guardians are neither.
      [{ kind: 'learner' }, ['Abel', 'Marta']],
      [{ kind: 'member' }, ['Hana', 'Ruth', 'Yonas']],
      [{ category: 'child' }, ['Hana']],
      [{ category: 'regular' }, ['Ruth']],
      [{ status: 'probation' }, ['Yonas']],
      [{ status: 'terminated' }, ['Ruth']],
      [{ gender: 'female' }, ['Abel', 'Hana', 'Ruth']],
      [{ gender: 'male' }, ['Marta', 'Yonas']],
      [{ educationLevelId: level }, ['Marta', 'Ruth']],
      [{ occupationId: occupation }, ['Marta', 'Ruth']],
      [{ employmentId: employment }, ['Marta', 'Ruth']],
      [{ occupationId: lists.occupations![1]!.id }, []],
      [{ profile: 'incomplete' }, ['Abel', 'Hana', 'Marta', 'Yonas']],
      [{ minAge: 18 }, ['Marta', 'Ruth', 'Yonas']],
      [{ maxAge: 13 }, ['Abel', 'Hana']],
      [{ minAge: 11, maxAge: 36 }, ['Abel', 'Yonas']],
    ];
    for (const [filters, names] of cases) {
      expect(await found(officer, filters), JSON.stringify(filters)).toEqual(names);
    }
  });

  test('filters and a text are combined', async () => {
    expect(await found(officer, { text: 'girma', kind: 'member' })).toEqual(['Ruth']);
    expect(
      await found(officer, { text: 'tesfay', category: 'candidate', status: 'probation' }),
    ).toEqual(['Yonas']);
    expect(
      await found(officer, { sectionId: ADULTS, gender: 'male', minAge: 30, kind: 'learner' }),
    ).toEqual(['Marta']);
    expect(await found(officer, { kind: 'learner', category: 'child' })).toEqual([]);
  });

  test('a filter that cannot be right is refused', async () => {
    for (const filters of [
      ...[{ minAge: -1 }, { maxAge: 121 }, { minAge: 'ten' }, { gender: 'other' }],
      ...[{ sectionId: 'Children' }, { profile: 'complete' }, { status: 'gone' }, { page: 0 }],
    ]) {
      expect(await found(officer, filters), JSON.stringify(filters)).toEqual([
        400,
        'app.invalid_request',
      ]);
    }
    const { status, body } = await search(officer, { minAge: 12, maxAge: 11 });
    expect([status, body.fields.map(({ path }: { path: string }) => path)]).toEqual([
      400,
      ['maxAge'],
    ]);
  });
});

testAlone('an age is counted by Ethiopian birthday, also from an estimate', async ({ system }) => {
  const officer = await signInWith(system, { role: 'records_officer' });
  // 12 Tahsas 2001, so 18 on 12 Tahsas 2019: 21 December 2026.
  await register(officer, bornOn(HANA, '2008-12-21'));
  // 2001 E.C. The estimate is 1 Megabit, 10 March 2009, so 18 in March 2027, although the school
  // protects him as a child until the end of 2019 E.C.
  await register(officer, { ...bornOn(HANA, '2009-03-10', 'year'), givenName: 'Abel' });
  const adults = () => found(officer, { minAge: 18 });
  const under18 = () => found(officer, { maxAge: 17 });

  system.clock.set('2026-12-20T20:59:00Z');
  expect([await adults(), await under18()]).toEqual([[], ['Abel', 'Hana']]);
  system.clock.set('2026-12-20T21:00:00Z');
  expect([await adults(), await under18()]).toEqual([['Hana'], ['Abel']]);
  system.clock.set('2027-03-09T21:00:00Z');
  expect([await adults(), await under18()]).toEqual([['Abel', 'Hana'], []]);
});

testAlone('a search is about today', async ({ system }) => {
  const officer = await signInWith(system, { role: 'records_officer' });
  const { id } = await registerMember(officer, HANA, CHILD_FORM);
  await moveToSection(system, id, JUNIORS, '2026-12-25');
  await setStatus(system, id, 'on_leave', '2026-12-25');
  const now = async () => [
    await found(officer, { sectionId: CHILDREN, status: 'active' }),
    await found(officer, { sectionId: JUNIORS, status: 'on_leave' }),
  ];

  expect(await now()).toEqual([['Hana'], []]);
  system.clock.set('2026-12-24T21:00:00Z');
  expect(await now()).toEqual([[], ['Hana']]);
});

testAlone('a search is read page by page, the best matches first', async ({ system }) => {
  const officer = await signInWith(system, { role: 'records_officer' });
  for (let index = 0; index < 51; index++) {
    const letters = String.fromCharCode(97 + (index % 26), 97 + Math.floor(index / 26));
    await register(officer, adult(`Abel, Sarat${letters}, Desta`));
  }
  await register(officer, adult('Zewdu, Sara, Desta'));

  const first = (await search(officer, { text: 'sara' })).body;
  const second = (await search(officer, { text: 'sara', page: 2 })).body;
  const third = (await search(officer, { text: 'sara', page: 3 })).body;

  expect([first.total, first.pageSize, first.items.length]).toEqual([52, 50, 50]);
  expect(first.items[0].givenName).toBe('Zewdu');
  const ids = [...first.items, ...second.items].map(({ id }: { id: string }) => id);
  expect(new Set(ids).size).toBe(52);
  expect(third).toEqual({ items: [], total: 52, pageSize: 50 });
});

describe('each role', () => {
  let system: TestSystem;
  let officer: TestClient;
  let occupationId: string;
  beforeAll(async () => {
    system = await startTestSystem();
    officer = await signInWith(system, { role: 'records_officer' });
    occupationId = (await officer.get('/api/lists')).body.lists.occupations[0].id;
    const work = { occupationId };
    await registerMember(officer, { ...HANA, work }, { ...CHILD_FORM, oldPaperId: 'WB/1' });
    await registerMember(
      officer,
      { ...HANA, ...bornOn(HANA, '2013-01-01'), givenName: 'Abel', work },
      { ...CHILD_FORM, oldPaperId: 'WB/2' },
    );
    await registerMember(
      officer,
      { ...YONAS, contact: { phones: ['0922 00 00 01'] }, work },
      { ...FIRST_SEMESTER, oldPaperId: 'WB/3' },
    );
  });
  afterAll(() => system.stop());

  /** Every filter by a personal detail, each with a value that everyone here has. */
  const personal = () => [
    ...[{ minAge: 5 }, { maxAge: 60 }, { minAge: 5, maxAge: 60 }, { occupationId }],
    ...[{ profile: 'incomplete' }],
  ];
  const everyone = ['Abel', 'Hana', 'Yonas'];

  test.each(['records_officer', 'hr_officer', 'hr_head'] as const)(
    '%s filters everyone by everything',
    async (role) => {
      const browser = await signInWith(system, { role });
      expect(await found(browser, { text: 'WB/' })).toEqual(everyone);
      expect(await found(browser, { text: '0922000001' })).toEqual(everyone);
      for (const filters of personal()) {
        expect(await found(browser, { ...filters, kind: 'member' })).toEqual(everyone);
      }
      expect(await found(browser, { gender: 'male' })).toEqual(['Yonas']);
      const { items } = (await search(browser, {})).body;
      expect(items[0]).toHaveProperty('isIncomplete');
      expect(items[0]).not.toHaveProperty('birthDate');
    },
  );

  test('system_administrator searches by basic details only', async () => {
    const browser = await signInWith(system, { role: 'system_administrator' });

    expect(await found(browser, { text: 'dawit' })).toEqual(['Abel', 'Hana']);
    expect(await found(browser, { text: 'WB/3' })).toEqual(['Yonas']);
    expect(await found(browser, { text: 'C19' })).toEqual(['Hana']);
    expect(await found(browser, { category: 'child', status: 'active' })).toEqual(['Abel', 'Hana']);
    expect(await found(browser, { sectionId: YOUTH, kind: 'member' })).toEqual(['Yonas']);
    // Neither the people nor their number tell whose phone it is, or that it is on record.
    for (const text of ['0922000001', '+251922000001', '000001', '0933 00 00 01']) {
      expect(await found(browser, { text }), text).toEqual([]);
    }
    for (const filters of [...personal(), { gender: 'male' }]) {
      expect(await found(browser, filters)).toEqual([403, 'app.no_access']);
      expect(await found(browser, { ...filters, text: 'nobody' })).toEqual([403, 'app.no_access']);
    }
    for (const item of (await search(browser, {})).body.items) {
      expect(item).not.toHaveProperty('isIncomplete');
    }
  });

  test('section_head finds only the own people, whatever is asked', async () => {
    const browser = await signInWith(system, { role: 'section_head', sectionId: CHILDREN });

    expect(await found(browser, {})).toEqual(['Hana']);
    expect(await found(browser, { text: 'WB/' })).toEqual(['Hana']);
    expect(await found(browser, { text: '0922000001' })).toEqual(['Hana']);
    // Her guardian belongs to no Section.
    expect(await found(browser, { text: '0933000001' })).toEqual(['Hana']);
    expect(await found(browser, { text: 'Sara' })).toEqual([]);
    expect(await found(browser, { text: 'Yonas' })).toEqual([]);
    expect(await found(browser, { sectionId: YOUTH })).toEqual([]);
    for (const filters of personal()) expect(await found(browser, filters)).toEqual(['Hana']);
    expect(await found(browser, { gender: 'male' })).toEqual([]);
  });

  test('with two roles, each filter applies only where the user has the access it needs', async () => {
    const browser = await signInWith(
      system,
      { role: 'system_administrator' },
      { role: 'section_head', sectionId: YOUTH },
    );

    expect(await found(browser, { text: 'WB/' })).toEqual(everyone);
    expect(await found(browser, { text: '0922000001' })).toEqual(['Yonas']);
    expect(await found(browser, { text: '0933000001' })).toEqual([]);
    for (const filters of personal()) expect(await found(browser, filters)).toEqual(['Yonas']);
    expect(await found(browser, { gender: 'female' })).toEqual([]);
    const { items } = (await search(browser, { kind: 'member' })).body;
    expect(items.map((item: object) => 'isIncomplete' in item)).toEqual([false, false, true]);
  });

  test('two Sections are searched as one', async () => {
    const browser = await signInWith(
      system,
      { role: 'section_head', sectionId: CHILDREN },
      { role: 'hr_officer', sectionId: JUNIORS },
    );
    expect(await found(browser, {})).toEqual(['Abel', 'Hana']);
    expect(await found(browser, { maxAge: 60, sectionId: JUNIORS })).toEqual(['Abel']);
    expect(await found(browser, { text: '0922000001' })).toEqual(['Abel', 'Hana']);
  });

  test('attendance_operator, auditor and strangers find nobody', async () => {
    for (const role of ['attendance_operator', 'auditor'] as const) {
      const browser = await signInWith(system, { role });
      expect(await found(browser, { text: 'Hana' })).toEqual([403, 'app.no_access']);
    }
    expect(await found(await signInWith(system), { text: 'Hana' })).toEqual([403, 'app.no_access']);
    expect((await search(system.client(), { text: 'Hana' })).status).toBe(401);
  });

  test('a guardian is found by name, and has no details to filter by', async () => {
    expect(await found(officer, { text: `${SARA.givenName} ${SARA.fatherName}` })).toEqual([
      'Sara',
      'Sara',
    ]);
    expect(await found(officer, { text: 'Sara', minAge: 0 })).toEqual([]);
    expect(await found(officer, { text: 'Sara', profile: 'incomplete' })).toEqual([]);
  });
});
