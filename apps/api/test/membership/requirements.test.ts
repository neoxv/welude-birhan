import { expect } from 'vitest';
import {
  CHILD_FORM,
  CLERGY_FORM,
  file,
  fileForm,
  FIRST_SEMESTER,
  HONORARY_FORM,
  membershipOf,
  PERMANENT_FORM,
  registerMember,
  standingOf,
  TRANSFER,
} from '../support/membership.ts';
import { record, signInAsHrHead, termination } from '../support/decisions.ts';
import { registerWithGuardian } from '../support/family.ts';
import { answered, bornOn, HANA, register, YONAS } from '../support/people.ts';
import { queryAsOwner } from '../support/postgres.ts';
import { INTERMEDIATES } from '../support/settings.ts';
import { test } from '../support/test.ts';
import { CHILDREN, signInWith } from '../support/users.ts';

/** Who may file which Form, and with what. The test clock is at 11 Tahsas 2019. */

const without = (form: Record<string, unknown>, field: string) =>
  Object.fromEntries(Object.entries(form).filter(([name]) => name !== field));

test.for([
  ['form', without(CHILD_FORM, 'type'), 'form.type'],
  [
    'completion of the semester',
    without(FIRST_SEMESTER, 'completionVerified'),
    'form.completionVerified',
  ],
  [
    'verified completion of the semester',
    { ...FIRST_SEMESTER, completionVerified: false },
    'form.completionVerified',
  ],
  ['reason for a Temporary Form', without(FIRST_SEMESTER, 'basis'), 'form.basis'],
  ['former school', without(TRANSFER, 'formerSchool'), 'form.formerSchool'],
  ['letter reference', { ...TRANSFER, letterReference: ' ' }, 'form.letterReference'],
  [
    'completion of Year 2',
    without(PERMANENT_FORM, 'completionVerified'),
    'form.completionVerified',
  ],
  [
    'verified completion of Year 2',
    { ...PERMANENT_FORM, completionVerified: false },
    'form.completionVerified',
  ],
  ['declaration', { ...PERMANENT_FORM, believerDeclared: false }, 'form.believerDeclared'],
  ['acceptance of the bylaws', without(PERMANENT_FORM, 'bylawsAccepted'), 'form.bylawsAccepted'],
  ['proof of church education', { ...CLERGY_FORM, clergy: {} }, 'form.clergy.churchEducation'],
  ['decision reference', without(HONORARY_FORM, 'decisionReference'), 'form.decisionReference'],
] as const)('a Form without the %s is refused', async ([, form, path], { system }) => {
  const officer = await signInWith(system, { role: 'records_officer' });
  const yonas = await register(officer, YONAS);

  for (const [response, field] of [
    [await officer.post('/api/members', { ...YONAS, givenName: 'Abel', form }), path],
    [await file(officer, yonas, form), path.replace('form.', '')],
  ] as const) {
    expect([response.status, response.body.code]).toEqual([400, 'app.invalid_request']);
    expect(response.body.fields.map((wrong: { path: string }) => wrong.path)).toEqual([field]);
  }

  expect((await officer.get('/api/people')).body.total).toBe(1);
  expect((await standingOf(officer, yonas)).isLearner).toBe(true);
});

test('a child without a guardian cannot file a Child Form, and nothing is saved', async ({
  system,
}) => {
  const officer = await signInWith(system, { role: 'records_officer' });

  const { status, body } = await officer.post('/api/members', {
    ...without(HANA, 'family'),
    form: CHILD_FORM,
  });

  expect([status, body.code]).toEqual([400, 'family.guardian_required']);
  expect((await officer.get('/api/people')).body.total).toBe(0);
});

test('on the 18th Ethiopian birthday the Permanent Form takes the place of the Child Form', async ({
  system,
}) => {
  const officer = await signInWith(system, { role: 'records_officer' });
  // 12 Tahsas 2001, so 18 on 12 Tahsas 2019: 21 December 2026.
  const person = bornOn(HANA, '2008-12-21');
  const id = await register(officer, person);
  const attempt = async (form: object) => {
    const { status, body } = await officer.post('/api/members', {
      ...(await answered(officer, person)),
      form,
    });
    return [status, body.code];
  };

  // The last minute in Addis Ababa before the birthday.
  system.clock.set('2026-12-20T20:59:00Z');
  expect((await membershipOf(officer, id)).canFile).toEqual(['child', 'temporary', 'honorary']);
  expect(await attempt(PERMANENT_FORM)).toEqual([400, 'membership.permanent_form_of_child']);
  expect(await attempt(CLERGY_FORM)).toEqual([400, 'membership.permanent_form_of_child']);
  expect(await attempt(CHILD_FORM)).toEqual([201, undefined]);

  system.clock.set('2026-12-20T21:00:00Z');
  // They may have been a Child until yesterday, if the paper says so.
  expect((await membershipOf(officer, id)).canFile).toEqual([
    ...['child', 'temporary', 'permanent', 'honorary'],
  ]);
  expect(await attempt(CHILD_FORM)).toEqual([400, 'membership.child_form_of_adult']);
  expect(await attempt(PERMANENT_FORM)).toEqual([201, undefined]);
});

test('nobody becomes a Member before the 4th Ethiopian birthday, by any Form', async ({
  system,
}) => {
  const officer = await signInWith(system, { role: 'records_officer' });
  // 12 Tahsas 2015, so 4 on 12 Tahsas 2019: 21 December 2026.
  const person = bornOn(HANA, '2022-12-21');
  const id = await register(officer, person);

  system.clock.set('2026-12-20T20:59:00Z');
  expect((await membershipOf(officer, id)).canFile).toEqual([]);
  for (const form of [CHILD_FORM, FIRST_SEMESTER, TRANSFER, PERMANENT_FORM, HONORARY_FORM]) {
    const { status, body } = await file(officer, id, form);
    expect([status, body.code], form.type).toEqual([400, 'membership.too_young']);
  }
  expect((await officer.get(`/api/people/${id}`)).body.sectionId).toBeNull();

  // They were too young for a Section too, and need one now: its letter begins the number.
  system.clock.set('2026-12-20T21:00:00Z');
  expect(await fileForm(officer, id, CHILD_FORM)).toBe('C190001');
  expect((await officer.get(`/api/people/${id}`)).body.sectionId).toBe(CHILDREN);
});

test('with an approximate birth date, someone is a child until certainly 18', async ({
  system,
}) => {
  const officer = await signInWith(system, { role: 'records_officer' });
  // Born in 2001 E.C., so on its last day, 5 Pagume, at the latest. That birthday is 10 September 2027.
  const id = await register(officer, bornOn(HANA, '2009-03-10', 'year'));

  system.clock.set('2027-09-09T09:00:00Z');
  expect((await membershipOf(officer, id)).canFile).toEqual(['child', 'temporary', 'honorary']);
  expect((await file(officer, id, PERMANENT_FORM)).body.code).toBe(
    'membership.permanent_form_of_child',
  );

  system.clock.set('2027-09-10T09:00:00Z');
  expect((await file(officer, id, CHILD_FORM)).body.code).toBe('membership.child_form_of_adult');
  expect(await fileForm(officer, id, PERMANENT_FORM)).toBe('I190001');
  expect((await officer.get(`/api/people/${id}`)).body.sectionId).toBe(INTERMEDIATES);
});

test('with an approximate birth date, the age of 4 is that of the estimate, as for the Section', async ({
  system,
}) => {
  const officer = await signInWith(system, { role: 'records_officer' });
  // 2015 E.C. is taken as 1 Megabit, which is 10 March 2023; the 4th birthday as 10 March 2027.
  const id = await register(officer, bornOn(HANA, '2023-03-10', 'year'));

  system.clock.set('2027-03-09T09:00:00Z');
  expect((await file(officer, id, CHILD_FORM)).body.code).toBe('membership.too_young');
  system.clock.set('2027-03-10T09:00:00Z');
  expect(await fileForm(officer, id, CHILD_FORM)).toBe('C190001');
});

test('a Member files only a Permanent Form, and only once', async ({ system }) => {
  const officer = await signInWith(system, { role: 'records_officer' });
  const members = {
    child: (await registerMember(officer, HANA, CHILD_FORM)).id,
    candidate: (await registerMember(officer, YONAS, FIRST_SEMESTER)).id,
    regular: (await registerMember(officer, YONAS, PERMANENT_FORM)).id,
    honorary: (await registerMember(officer, YONAS, HONORARY_FORM)).id,
  };
  const refusals = async (id: string) =>
    Promise.all(
      [CHILD_FORM, FIRST_SEMESTER, HONORARY_FORM, PERMANENT_FORM].map(
        async (form) => (await file(officer, id, form)).body.code,
      ),
    );
  const already = 'membership.already_member';

  expect(await refusals(members.child)).toEqual([
    ...[already, already, already],
    'membership.permanent_form_of_child',
  ]);
  for (const id of [members.regular, members.honorary]) {
    expect((await membershipOf(officer, id)).canFile).toEqual([]);
    expect(await refusals(id)).toEqual([
      ...[already, already, already],
      'membership.form_not_needed',
    ]);
  }
  expect((await membershipOf(officer, members.candidate)).canFile).toEqual(['permanent']);
  expect(await refusals(members.candidate)).toEqual([already, already, already, undefined]);
});

test('someone who left the school files no Form', async ({ system }) => {
  const officer = await signInWith(system, { role: 'records_officer' });
  const { id } = await registerMember(officer, YONAS, FIRST_SEMESTER);
  const head = await signInAsHrHead(system);
  await record(head, id, await termination(head, '2026-12-20'));

  expect((await membershipOf(officer, id)).canFile).toEqual([]);
  for (const form of [FIRST_SEMESTER, PERMANENT_FORM]) {
    const { status, body } = await file(officer, id, form);
    expect([status, body.code]).toEqual([409, 'membership.terminated']);
  }
});

test('someone on record only for another person must be registered first', async ({ system }) => {
  const officer = await signInWith(system, { role: 'records_officer' });
  const { guardian } = await registerWithGuardian(officer, HANA);

  expect(await membershipOf(officer, guardian)).toEqual({
    membership: null,
    canFile: [],
    isOwn: false,
  });
  const { status, body } = await file(officer, guardian, HONORARY_FORM);
  expect([status, body.code]).toEqual([409, 'membership.not_registered']);
  expect((await file(officer, crypto.randomUUID(), CHILD_FORM)).status).toBe(404);
});

test('two officers who file for the same person at once make one Member', async ({ system }) => {
  const officer = await signInWith(system, { role: 'records_officer' });
  const [learner, candidate] = [
    await register(officer, YONAS),
    (await registerMember(officer, YONAS, FIRST_SEMESTER)).id,
  ];

  for (const id of [learner, candidate]) {
    const answers = await Promise.all([1, 2, 3].map(() => file(officer, id, PERMANENT_FORM)));
    expect(answers.map(({ status }) => status).sort()).toEqual([201, 409, 409]);
  }
  const forms = await queryAsOwner(
    system.database,
    `SELECT 1 FROM membership.form WHERE type = 'permanent'`,
  );
  expect(forms).toHaveLength(2);
});
