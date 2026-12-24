import { setTimeout } from 'node:timers/promises';
import pg from 'pg';
import { expect, onTestFinished, vi } from 'vitest';
import { auditEntries, whileChangesWait } from '../support/audit.ts';
import type { TestClient } from '../support/client.ts';
import { familyOf, guardedBy, registerWithGuardian, relationship } from '../support/family.ts';
import { TRANSFER } from '../support/membership.ts';
import { bornOn, HANA, notDuplicates, register, SARA, YONAS } from '../support/people.ts';
import { queryAsOwner } from '../support/postgres.ts';
import { JUNIORS } from '../support/settings.ts';
import { test } from '../support/test.ts';
import { CHILDREN, signInWith, YOUTH } from '../support/users.ts';

const search = async (officer: TestClient, person: object) =>
  (await officer.post('/api/duplicates/search', person)).body;
const total = async (officer: TestClient) => (await officer.get('/api/people')).body.total;
const undecided = [409, 'duplicates.undecided'];
const attempt = async (officer: TestClient, person: object) => {
  const { status, body } = await officer.post('/api/people', person);
  return status === 201 ? 'registered' : [status, body.code];
};

/** Born in 2008 E.C., as in the acceptance case AC-02. */
const HAILE = {
  givenName: 'Haile',
  fatherName: 'Gebru',
  grandfatherName: 'Tesfaye',
  personal: { gender: 'male', birthDate: { date: '2016-03-09', precision: 'year' } },
  contact: { phones: ['0911 00 00 01'] },
  family: { guardian: { relative: { kind: 'new', ...SARA } } },
};
const hayle = (guardian: string) => ({
  ...HAILE,
  givenName: 'Hayle',
  contact: { phones: [] },
  ...guardedBy(guardian),
});

test('saving is refused until each possible duplicate is decided', async ({ system }) => {
  const officer = await signInWith(system, { role: 'records_officer' });
  const { child: haile, guardian } = await registerWithGuardian(officer, HAILE);

  const { status, body } = await officer.post('/api/people', hayle(guardian));

  expect([status, body.code]).toEqual(undecided);
  expect(body.fields.map(({ path }: { path: string }) => path)).toEqual(['notDuplicateOf']);
  // The answer says nothing about whom it is.
  expect(JSON.stringify(body)).not.toContain(haile);
  expect(await total(officer)).toBe(2);

  const found = await search(officer, {
    as: 'learner',
    ...hayle(guardian),
    birthDate: HAILE.personal.birthDate,
    guardianId: guardian,
  });
  expect(found).toEqual({
    items: [
      {
        id: haile,
        givenName: 'Haile',
        fatherName: 'Gebru',
        grandfatherName: 'Tesfaye',
        sectionId: CHILDREN,
        isLearner: true,
        isFormerLearner: false,
        ...{ memberNumber: null, category: null, status: null },
        reasons: ['same_names', 'birth_year', 'phone'],
        gender: 'male',
        birthDate: HAILE.personal.birthDate,
        phones: ['+251911000001'],
        guardian: {
          givenName: 'Sara',
          fatherName: 'Girma',
          grandfatherName: 'Wolde',
          phones: ['+251933000001'],
        },
      },
    ],
    guardianReasons: [],
  });

  // An answer about somebody else does not help.
  const wrong = { ...hayle(guardian), notDuplicateOf: [guardian] };
  expect(await attempt(officer, wrong)).toEqual(undecided);
  const right = { ...hayle(guardian), notDuplicateOf: [haile] };
  expect(await attempt(officer, right)).toBe('registered');
  expect(await total(officer)).toBe(3);
});

test('what makes two people alike', async ({ system }) => {
  const officer = await signInWith(system, { role: 'hr_officer' });
  await register(officer, YONAS);
  const names = { givenName: 'Yonas', fatherName: 'Tesfaye', grandfatherName: 'Bekele' };
  const day = YONAS.personal.birthDate;
  const born = (date: string, precision = 'year') => ({ date, precision });
  const shared = { phones: ['+251911234567'] };
  const other = { ...names, grandfatherName: 'Alemu' };
  const reordered = { givenName: 'Tesfaye', fatherName: 'Yonas', grandfatherName: 'Bekele' };

  const cases: [label: string, person: object, reasons: string[] | null][] = [
    ['the same', { ...names, ...shared, birthDate: day }, ['same_names', 'birth_date', 'phone']],
    [
      'another day in the year',
      { ...names, birthDate: born('2008-01-01', 'day') },
      ['same_names', 'birth_year'],
    ],
    // Yonas was born on the first day of 2000 E.C.
    ['the year before', { ...names, birthDate: born('2007-03-10') }, ['same_names', 'birth_year']],
    ['two years earlier', { ...names, birthDate: born('2006-03-10') }, null],
    [
      'two years earlier as an estimated age',
      { ...names, birthDate: born('2006-06-21', 'age') },
      ['same_names', 'birth_year'],
    ],
    ['no birth date', names, ['same_names']],
    [
      'another year, the same phone',
      { ...names, ...shared, birthDate: born('1990-03-10') },
      ['same_names', 'phone'],
    ],
    ['another grandfather', { ...other, birthDate: born('2008-03-09') }, null],
    ['another grandfather, no birth date', other, null],
    [
      'another grandfather, the same day',
      { ...other, birthDate: day },
      ['given_and_father_names', 'birth_date'],
    ],
    [
      'another grandfather, the same phone',
      { ...other, ...shared },
      ['given_and_father_names', 'phone'],
    ],
    [
      'another grandfather and year, the same phone',
      { ...other, ...shared, birthDate: born('1990-03-10') },
      null,
    ],
    [
      'another order',
      { ...reordered, birthDate: born('2008-03-09') },
      ['reordered_names', 'birth_year'],
    ],
    // Such as a grandson with the names in the family.
    ['another order, no birth date', { ...reordered, ...shared }, null],
    [
      'the same phone and birth date only',
      { ...names, givenName: 'Abel', ...shared, birthDate: day },
      null,
    ],
    ['another father', { ...names, fatherName: 'Dawit', ...shared, birthDate: day }, null],
  ];
  for (const [label, person, reasons] of cases) {
    const { items } = await search(officer, { as: 'learner', phones: [], ...person });
    expect(
      items.map((item: { reasons: string[] }) => item.reasons),
      label,
    ).toEqual(reasons ? [reasons] : []);
  }
});

test('a name of two words is found however it is divided', async ({ system }) => {
  const officer = await signInWith(system, { role: 'records_officer' });
  await register(officer, {
    ...YONAS,
    givenName: 'Haile Mariam',
    fatherName: 'Bekele',
    grandfatherName: 'Tesfaye',
  });
  const reasons = async (givenName: string, fatherName: string, grandfatherName: string) =>
    (await search(officer, { as: 'learner', givenName, fatherName, grandfatherName })).items[0]
      ?.reasons;

  expect(await reasons('Hailemariam', 'Bekele', 'Tesfaye')).toEqual(['same_names']);
  expect(await reasons('Hayle', 'Maryam', 'Bekele')).toEqual(['same_names']);
  expect(await reasons('H/Mariam', 'Bekele', 'Tesfaye')).toEqual(['same_names']);
  expect(await reasons('Haile', 'Bekele', 'Tesfaye')).toBeUndefined();
  expect(await reasons('Haile', 'Mariam', 'Tesfaye')).toBeUndefined();
});

test('brothers and sisters are registered without a question', async ({ system }) => {
  const officer = await signInWith(system, { role: 'records_officer' });
  const { guardian } = await registerWithGuardian(officer, HANA);

  // The same father, grandfather, phone and guardian, and for a twin the same birth date.
  const twin = { ...HANA, givenName: 'Abel', ...guardedBy(guardian) };
  expect(await attempt(officer, twin)).toBe('registered');
  expect(
    await attempt(officer, { ...bornOn(twin as never, '2014-01-01'), givenName: 'Hanan' }),
  ).toBe('registered');
  // A father, who has the phone and two of the names.
  const father = { givenName: 'Dawit', fatherName: 'Alemu', grandfatherName: 'Hana' };
  expect(await attempt(officer, { ...YONAS, ...father, contact: HANA.contact })).toBe('registered');
});

test('a new guardian is asked about as well, and the existing one can be used', async ({
  system,
}) => {
  const officer = await signInWith(system, { role: 'hr_officer' });
  const { guardian } = await registerWithGuardian(officer, HANA);
  const abel = {
    ...HANA,
    givenName: 'Abel',
    family: guardedBy({ ...SARA, givenName: 'Sarah' }).family,
  };

  const { status, body } = await officer.post('/api/people', abel);

  expect([status, body.code]).toEqual(undecided);
  expect(body.fields.map(({ path }: { path: string }) => path)).toEqual([
    'family.guardian.relative.notDuplicateOf',
  ]);
  const { items } = await search(officer, { as: 'relative', ...SARA });
  expect(items).toMatchObject([
    { id: guardian, isLearner: false, reasons: ['same_names', 'phone'] },
  ]);
  expect(await total(officer)).toBe(2);

  const used = await officer.post(`/api/duplicates/${guardian}/same-person`, { as: 'relative' });
  expect(used.status).toBe(204);
  const id = await register(officer, { ...abel, ...guardedBy(guardian) });
  expect((await familyOf(officer, id)).relatives).toMatchObject([{ personId: guardian }]);
  expect(await total(officer)).toBe(3);
});

test('both the newcomer and the guardian can be undecided at once', async ({ system }) => {
  const officer = await signInWith(system, { role: 'records_officer' });
  const { child, guardian } = await registerWithGuardian(officer, HANA);
  const relative = { kind: 'new', ...SARA };
  const paths = async (person: object) =>
    (await officer.post('/api/people', person)).body.fields?.map(
      ({ path }: { path: string }) => path,
    );

  expect(await paths(HANA)).toEqual(['notDuplicateOf', 'family.guardian.relative.notDuplicateOf']);
  const decided = { ...HANA, notDuplicateOf: [child] };
  expect(await paths(decided)).toEqual(['family.guardian.relative.notDuplicateOf']);
  // What was decided about the newcomer does not count for the guardian.
  const wrong = {
    guardian: { relative: { ...relative, notDuplicateOf: [child] } },
  };
  expect(await paths({ ...decided, family: wrong })).toEqual([
    'family.guardian.relative.notDuplicateOf',
  ]);
  const right = {
    guardian: { relative: { ...relative, notDuplicateOf: [guardian] } },
  };
  expect(await attempt(officer, { ...decided, family: right })).toBe('registered');
});

test('a newcomer and their own new guardian are compared too', async ({ system }) => {
  const officer = await signInWith(system, { role: 'records_officer' });
  const { givenName, fatherName, grandfatherName } = HANA;
  const own = { kind: 'new', givenName, fatherName, grandfatherName, phones: SARA.phones };
  const withGuardian = (guardian: object) => ({ ...HANA, family: { guardian } });

  const { status, body } = await officer.post('/api/people', withGuardian({ relative: own }));
  expect([status, body.code]).toEqual(undecided);
  expect(body.fields.map(({ path }: { path: string }) => path)).toEqual([
    'family.guardian.isSomeoneElse',
  ]);
  expect(await total(officer)).toBe(0);

  const asked = {
    as: 'learner',
    ...{ givenName, fatherName, grandfatherName },
    guardianPhones: SARA.phones,
  };
  expect(await search(officer, { ...asked, guardian: own })).toEqual({
    items: [],
    guardianReasons: ['same_names', 'phone'],
  });
  expect((await search(officer, { ...asked, guardian: SARA })).guardianReasons).toEqual([]);

  const decided = withGuardian({ relative: own, isSomeoneElse: true });
  expect(await attempt(officer, decided)).toBe('registered');
  expect(await total(officer)).toBe(2);
  // It is remembered like any other decision.
  expect(await auditEntries(system, 'duplicates.not_duplicate')).toHaveLength(2);
});

test('a relative added later is asked about in the same way', async ({ system }) => {
  const officer = await signInWith(system, { role: 'records_officer' });
  const { child, guardian } = await registerWithGuardian(officer, HANA);
  const yonas = await register(officer, YONAS);
  const add = (relative: object) =>
    relationship(officer, 'Sibling').then((relationshipId) =>
      officer.post(`/api/people/${yonas}/family`, { relationshipId, relative }),
    );

  const { status, body } = await add({ kind: 'new', ...SARA });
  expect([status, body.code]).toEqual(undecided);
  expect(body.fields[0].path).toBe('relative.notDuplicateOf');
  expect((await familyOf(officer, yonas)).relatives).toEqual([]);

  expect((await add({ kind: 'existing', id: guardian })).status).toBe(204);
  const notDuplicateOf = await notDuplicates(officer, { as: 'relative', ...SARA });
  expect((await add({ kind: 'new', ...SARA, notDuplicateOf })).status).toBe(204);
  expect((await familyOf(officer, yonas)).relatives).toHaveLength(2);
  expect(child).not.toBe(yonas);
});

test('two officers who register the same person at the same moment', async ({ system }) => {
  const [one, two] = [
    await signInWith(system, { role: 'records_officer' }),
    await signInWith(system, { role: 'hr_officer' }),
  ];

  // One waits to be saved, and the other for its turn.
  const answers = await whileChangesWait(system, 1, () => [
    one.post('/api/people', YONAS),
    two.post('/api/people', { ...YONAS, fatherName: 'Tesfay' }),
  ]);
  expect(answers.map(({ status }) => status).sort()).toEqual([201, 409]);
  expect(await total(one)).toBe(1);

  // Two sisters whose guardian is new to both officers.
  const sisters = await whileChangesWait(system, 1, () => [
    one.post('/api/people', HANA),
    two.post('/api/people', { ...HANA, givenName: 'Liya' }),
  ]);
  expect(sisters.map(({ status }) => status).sort()).toEqual([201, 409]);
  expect(await total(one)).toBe(3);

  // A guardian added to someone on record, against one who is registered with a child.
  const guardian = { ...SARA, givenName: 'Meron' };
  const yonas = (await one.get('/api/people')).body.items.find(
    ({ givenName }: typeof YONAS) => givenName === 'Yonas',
  ).id;
  const relationshipId = await relationship(one, 'Sibling');
  const relatives = await whileChangesWait(system, 1, () => [
    one.post(`/api/people/${yonas}/family`, {
      relationshipId,
      relative: { kind: 'new', ...guardian },
    }),
    two.post('/api/people', { ...HANA, givenName: 'Ruth', ...guardedBy(guardian) }),
  ]);
  expect(relatives.map(({ status }) => status).filter((status) => status === 409)).toHaveLength(1);
});

test('others are served while many officers register at once', async ({ system }) => {
  const officer = await signInWith(system, { role: 'records_officer' });
  const yonas = await register(officer, YONAS);
  const relationshipId = await relationship(officer, 'Sibling');
  const owner = new pg.Client({ connectionString: system.database.ownerUrl });
  await owner.connect();
  // Whoever registers first cannot finish, and everyone after them has to wait.
  await owner.query('BEGIN; LOCK TABLE audit.entry IN SHARE MODE');

  const letters = [...'abcdefg'];
  const saving = letters.flatMap((letter) => [
    officer.post('/api/people', { ...YONAS, givenName: `Learner${letter}` }),
    officer.post('/api/members', { ...YONAS, givenName: `Member${letter}`, form: TRANSFER }),
    officer.post(`/api/people/${yonas}/family`, {
      relationshipId,
      relative: { kind: 'new', ...SARA, givenName: `Relative${letter}` },
    }),
  ]);
  try {
    for (let count = 0; count < 10; count++) {
      const started = performance.now();
      const answer = await Promise.race([officer.get('/api/people'), setTimeout(1000)]);
      expect(answer?.status, 'an answer within a second').toBe(200);
      await setTimeout(Math.max(0, 100 - (performance.now() - started)));
    }
  } finally {
    // Which lets go of the lock.
    await owner.end();
  }

  const statuses = (await Promise.all(saving)).map(({ status }) => status);
  expect(statuses).toEqual(letters.flatMap(() => [201, 201, 204]));
});

test('a newcomer who files a Form at once is asked about in the same way', async ({ system }) => {
  const officer = await signInWith(system, { role: 'records_officer' });
  const yonas = await register(officer, YONAS);
  const member = async (person: object) => {
    const { status, body } = await officer.post('/api/members', { ...person, form: TRANSFER });
    return [status, body.code ?? body.memberNumber];
  };

  expect(await member(YONAS)).toEqual(undecided);
  expect(await total(officer)).toBe(1);
  // The refused attempt used no Member Number.
  expect(await member({ ...YONAS, notDuplicateOf: [yonas] })).toEqual([201, 'Y190001']);
  expect(await total(officer)).toBe(2);
});

test('decisions are logged without any personal value', async ({ system }) => {
  const officer = await signInWith(system, { role: 'records_officer' });
  const { user } = (await officer.get('/api/session')).body;
  const { child: hana, guardian } = await registerWithGuardian(officer, HANA);
  const again = { ...HANA, ...guardedBy(guardian) };

  await attempt(officer, again);
  await attempt(officer, { ...again, notDuplicateOf: [hana] });
  await officer.post(`/api/duplicates/${hana}/same-person`, { as: 'learner' });

  const log = (await auditEntries(system)).filter(({ action }) => action.startsWith('duplicates.'));
  const id = log.find(({ person_id }) => person_id !== hana)!.person_id;
  expect(log.map(({ action, person_id }) => [action, person_id])).toEqual([
    ['duplicates.not_duplicate', id],
    ['duplicates.not_duplicate', hana],
    ['duplicates.same_person', hana],
  ]);
  for (const entry of log) {
    expect(entry).toMatchObject({ actor_id: user.id, changes: {}, details: {} });
  }
  const pairs = await queryAsOwner(
    system.database,
    'SELECT person_id, other_id FROM people.not_duplicate',
  );
  expect(pairs).toEqual([
    Object.fromEntries([hana, id].sort().map((it, i) => [i ? 'other_id' : 'person_id', it])),
  ]);
});

test('seeing a child or a guardian in the question is logged', async ({ system }) => {
  const officer = await signInWith(system, { role: 'records_officer' });
  const { child, guardian } = await registerWithGuardian(officer, HANA);
  const viewed = async (action: string) =>
    (await auditEntries(system, action)).map(({ person_id }) => person_id);
  const before = (await viewed('family.guardian_viewed')).length;

  await search(officer, { as: 'learner', ...HANA });
  expect(await viewed('people.child_details_viewed')).toEqual([child]);
  await search(officer, { as: 'relative', ...SARA });
  expect((await viewed('family.guardian_viewed')).slice(before)).toEqual([child, child]);
  expect(await viewed('people.child_details_viewed')).toEqual([child]);
  expect(guardian).not.toBe(child);
});

test('an officer of one Section is not told that someone elsewhere is alike', async ({
  system,
}) => {
  const officer = await signInWith(system, { role: 'records_officer' });
  const { child: hana, guardian } = await registerWithGuardian(officer, HANA);
  const sister = { ...HANA, givenName: 'Liya', ...guardedBy(guardian) };
  const junior = await register(officer, { ...sister, sectionId: JUNIORS });
  // A guardian whose children are all in another Section.
  const { guardian: abebe } = await registerWithGuardian(
    officer,
    { ...HANA, givenName: 'Ruth', fatherName: 'Abebe', sectionId: JUNIORS },
    { ...SARA, givenName: 'Abebe', phones: ['0944 00 00 01'] },
  );
  const limited = await signInWith(system, { role: 'records_officer', sectionId: CHILDREN });

  const nobody = { items: [], guardianReasons: [] };
  const newGuardian = { ...SARA, givenName: 'Abebe', phones: ['0944 00 00 01'] };
  expect(await search(limited, { as: 'learner', ...sister, guardianId: guardian })).toEqual(nobody);
  expect(await search(limited, { as: 'relative', ...newGuardian })).toEqual(nobody);
  // No answer tells an id of someone elsewhere from one that belongs to nobody.
  for (const id of [junior, abebe, crypto.randomUUID()]) {
    const asked = [
      await limited.post(`/api/duplicates/${id}/same-person`, { as: 'learner' }),
      await limited.post(`/api/duplicates/${id}/same-person`, { as: 'relative' }),
      await limited.post('/api/duplicates/search', { as: 'learner', ...HANA, guardianId: id }),
    ];
    expect(asked.map(({ status, body }) => [status, body.code])).toEqual(
      Array(3).fill([403, 'app.no_access']),
    );
  }

  // So they are not stuck. Naming the person makes no difference, also not to what is remembered.
  const answer = await limited.post('/api/people', { ...sister, notDuplicateOf: [junior] });
  expect([answer.status, Object.keys(answer.body)]).toEqual([201, ['id']]);
  const child = { ...HANA, givenName: 'Meron', ...guardedBy(newGuardian) };
  expect(await attempt(limited, child)).toBe('registered');
  expect(await auditEntries(system, 'duplicates.not_duplicate')).toEqual([]);
  const open = await auditEntries(system, 'duplicates.left_open');
  expect(open.map(({ person_id }) => person_id)).toEqual([
    answer.body.id,
    junior,
    open[2]!.record_id,
    abebe,
  ]);

  // People of the own Section, and their guardians, are asked about as usual.
  expect(await attempt(limited, { ...HANA, ...guardedBy(guardian) })).toEqual(undecided);
  expect((await search(limited, { as: 'learner', ...HANA })).items).toMatchObject([
    { id: hana, phones: ['+251922000001'] },
  ]);
  expect((await search(limited, { as: 'relative', ...SARA })).items).toMatchObject([
    { id: guardian },
  ]);
  // The guardian belongs to no Section, so there is no profile that the officer could open.
  expect(await search(limited, { as: 'learner', ...SARA })).toEqual(nobody);
});

test('an officer of one Section learns only the name and phones of a relative from elsewhere', async ({
  system,
}) => {
  const officer = await signInWith(system, { role: 'records_officer' });
  const names = { givenName: 'Yonas', fatherName: 'Tesfaye', grandfatherName: 'Bekele' };
  // An adult in Youth, whose own guardian has another phone, looks after a child in Children.
  const { child: yonas } = await registerWithGuardian(officer, bornOn(YONAS, '1996-09-12'));
  await register(officer, { ...HANA, ...guardedBy(yonas) });
  const limited = await signInWith(system, { role: 'records_officer', sectionId: CHILDREN });
  const about = (reasons: string[]) => ({
    items: [{ ...names, id: yonas, phones: ['+251911234567'], reasons }],
    guardianReasons: [],
  });
  const asked = (more: object) => search(limited, { as: 'relative', ...names, ...more });

  expect(await asked({})).toEqual(about(['same_names']));
  expect(await asked({ phones: YONAS.contact.phones })).toEqual(about(['same_names', 'phone']));
  // Neither what is said nor whether anyone is found tells when they were born.
  for (const date of ['1996-09-12', '1997-01-01', '1980-01-01']) {
    const birthDate = { date, precision: 'day' };
    expect(await asked({ birthDate })).toEqual(about(['same_names']));
    const other = { birthDate, grandfatherName: 'Alemu' };
    expect((await asked(other)).items).toEqual([]);
  }
  // Nor do the reasons tell the phone of their guardian.
  expect(await asked({ phones: SARA.phones })).toEqual(about(['same_names']));
  expect((await asked({ phones: SARA.phones, grandfatherName: 'Alemu' })).items).toEqual([]);

  // Someone who may see them learns it all.
  const birthDate = { date: '1996-09-12', precision: 'day' };
  const { items } = await search(officer, { as: 'relative', ...names, birthDate });
  expect(items).toMatchObject([
    { sectionId: YOUTH, isLearner: true, birthDate, reasons: ['same_names', 'birth_date'] },
  ]);
});

test('the work for a request does not tell that someone hidden is alike', async ({ system }) => {
  const officer = await signInWith(system, { role: 'records_officer' });
  const names = { givenName: 'Abebe', fatherName: 'Kassa', grandfatherName: 'Lemma' };
  const elsewhere = { ...bornOn(YONAS, '1996-09-12'), ...names };
  const limited = await signInWith(system, { role: 'records_officer', sectionId: CHILDREN });
  const query = vi.spyOn(pg.Client.prototype, 'query');
  onTestFinished(() => query.mockRestore());
  const queriesOf = async (request: () => Promise<{ status: number }>) => {
    query.mockClear();
    expect((await request()).status).toBeLessThan(300);
    return query.mock.calls.length;
  };
  const searching = (as: string) =>
    queriesOf(() => limited.post('/api/duplicates/search', { as, ...names }));
  const registering = (givenName: string, guardian: object) =>
    queriesOf(() =>
      limited.post('/api/people', { ...HANA, givenName, ...guardedBy({ ...SARA, ...guardian }) }),
    );
  // The first request of all also reads what is then kept.
  await searching('learner');

  const without = [await searching('learner'), await searching('relative')];
  await register(officer, elsewhere);
  const withOne = [await searching('learner'), await searching('relative')];
  expect(withOne).toEqual(without);

  const others = { ...elsewhere, givenName: 'Zerihun' };
  for (let count = 0; count < 5; count++) await register(officer, others);
  const none = await registering('Liya', {});
  const one = await registering('Ruth', names);
  expect(await registering('Meron', { ...names, givenName: 'Zerihun' })).toBe(one);
  // That it is left open is logged, once for all of them.
  expect(one - none).toBe(1);
});

test('who may ask about duplicates', async ({ system }) => {
  const officer = await signInWith(system, { role: 'records_officer' });
  const yonas = await register(officer, YONAS);
  const cases = [
    { role: 'system_administrator', may: false },
    { role: 'records_officer', may: true },
    { role: 'records_officer', sectionId: YOUTH, may: true },
    { role: 'hr_officer', may: true },
    { role: 'hr_head', may: false },
    { role: 'attendance_operator', may: false },
    { role: 'section_head', sectionId: YOUTH, may: false },
    { role: 'auditor', may: false },
  ] as const;
  for (const { may, ...grant } of cases) {
    const browser = await signInWith(system, grant);
    const label = JSON.stringify(grant);
    const found = await browser.post('/api/duplicates/search', { as: 'learner', ...YONAS });
    expect(found.status, label).toBe(may ? 200 : 403);
    if (may) expect(found.body.items, label).toMatchObject([{ id: yonas }]);
    const same = await browser.post(`/api/duplicates/${yonas}/same-person`, { as: 'learner' });
    expect(same.status, label).toBe(may ? 204 : 403);
  }
  const stranger = system.client();
  expect((await stranger.post('/api/duplicates/search', { as: 'learner', ...YONAS })).status).toBe(
    401,
  );
});
