import type { Role } from '@wbssms/shared/identity';
import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import { whileChangesWait } from '../support/audit.ts';
import type { TestClient } from '../support/client.ts';
import {
  activation,
  answerTo,
  callingOff,
  callOff,
  leave,
  linkAccount,
  move,
  periodsOf,
  possible,
  readmission,
  record,
  signInAsHrHead,
  suspension,
  termination,
  toSpecialRegular,
} from '../support/decisions.ts';
import { ExampleImportModule } from '../support/example-import.ts';
import {
  CHILD_FORM,
  fileForm,
  FIRST_SEMESTER,
  membershipOf,
  PERMANENT_FORM,
  registerMember,
  standingOf,
  TRANSFER,
} from '../support/membership.ts';
import { bornOn, HANA, register, YONAS } from '../support/people.ts';
import { JUNIORS } from '../support/settings.ts';
import { startTestSystem, type TestSystem } from '../support/system.ts';
import { CHILDREN, createUser, type GrantDetails, signInWith, YOUTH } from '../support/users.ts';

/** Changes that are recorded but have not begun. Everyone joined today unless a test says otherwise. */

const TODAY = '2026-12-20';
let system: TestSystem;
let officer: TestClient;
let head: TestClient;
beforeEach(async () => {
  system = await startTestSystem({ modules: [ExampleImportModule] });
  officer = await signInWith(system, { role: 'records_officer' });
  head = await signInAsHrHead(system);
});
afterEach(() => system.stop());

const member = async (person: object = YONAS, form: object = PERMANENT_FORM) =>
  (await registerMember(officer, person, form)).id;
const on = (day: string) => system.clock.set(`${day}T09:00:00Z`);
const statuses = (id: string) => periodsOf(head, id, 'status');
const plannedFor = async (id: string) => (await possible(head, id, TODAY)).planned;

/** Someone who has been Regular since that day, through an import. */
async function regularSince(joinedOn: string): Promise<string> {
  const personId = await register(officer, bornOn(YONAS, '1970-01-01'));
  const rows = [{ personId, joinedOn, form: PERMANENT_FORM }];
  expect((await officer.post('/api/example-import', { rows })).status).toBe(201);
  return personId;
}

describe('a change that has not begun can be called off', () => {
  test('and what was so before it goes on, while the plan stays on record with why it ended', async () => {
    const id = await member();
    await record(head, id, await termination(head, '2027-03-01'));
    expect(await plannedFor(id)).toEqual([
      {
        ...{ id: expect.any(String), kind: 'status', value: 'terminated' },
        ...{ startsOn: '2027-03-01', endsSpecialRegular: false },
      },
    ]);

    await callOff(head, id, 'status', { reason: 'He came back', decisionReference: 'MC/50/2019' });

    expect(await statuses(id)).toEqual([['active', TODAY, null]]);
    expect(await plannedFor(id)).toEqual([]);
    const { items } = (await head.get(`/api/people/${id}/timeline`)).body;
    expect(items[0]).toMatchObject({
      ...{ value: 'terminated', startsOn: '2027-03-01', isReplaced: true },
      decision: { decisionReference: 'MC/33/2019' },
      calledOff: { reason: 'He came back', decisionReference: 'MC/50/2019' },
    });
    on('2027-03-02');
    expect((await standingOf(officer, id)).status).toBe('active');
  });

  test('a leave, a move to another Section and Special Regular alike', async () => {
    const id = await regularSince('2000-01-10');
    const [[section]] = (await periodsOf(head, id, 'section')) as [[string]];
    await record(
      head,
      id,
      leave('2027-01-10', '2027-02-10'),
      toSpecialRegular('2027-01-15'),
      move(CHILDREN, '2027-01-20'),
    );
    expect((await plannedFor(id)).map(({ kind }: { kind: string }) => kind)).toEqual([
      ...['status', 'category', 'section'],
    ]);

    for (const kind of ['section', 'category', 'status'] as const) await callOff(head, id, kind);

    on('2027-02-01');
    expect(await statuses(id)).toEqual([['active', '2000-01-10', null]]);
    expect(await periodsOf(head, id, 'category')).toEqual([['regular', '2000-01-10', null]]);
    expect(await periodsOf(head, id, 'section')).toEqual([[section, TODAY, null]]);
  });

  test('and a leave that it would have cut short lasts as long as was decided', async () => {
    const id = await member();
    await record(
      head,
      id,
      leave(TODAY, '2027-01-20'),
      suspension('2027-01-05', '2027-01-10'),
      await termination(head, '2027-01-03'),
    );
    expect(await statuses(id)).toEqual([
      ['on_leave', TODAY, '2027-01-02'],
      ['terminated', '2027-01-03', null],
    ]);

    await callOff(head, id, 'status');

    // The suspension gave way to the termination. It can be recorded again.
    expect(await statuses(id)).toEqual([
      ['on_leave', TODAY, '2027-01-20'],
      ['active', '2027-01-21', null],
    ]);
  });

  test('only the last one of its kind, because it was decided on the others', async () => {
    const id = await member();
    await record(head, id, await termination(head, '2027-02-01'));
    const [end] = await plannedFor(id);
    await record(head, id, readmission('2027-03-01', '2027-04-01'));
    const [back] = await plannedFor(id);

    expect(await answerTo(head, id, callingOff(end.id))).toEqual([409, 'membership.later_plan']);
    expect(await answerTo(head, id, callingOff(back.id))).toEqual([204]);
    expect(await answerTo(head, id, callingOff(end.id))).toEqual([204]);

    expect(await statuses(id)).toEqual([['active', TODAY, null]]);
  });

  test('a decision on the very day of another leaves that one as it was', async () => {
    const id = await member();
    await record(head, id, leave('2027-01-10', '2027-02-10'), activation('2027-01-10'));

    await callOff(head, id, 'status');

    expect(await statuses(id)).toEqual([
      ['active', TODAY, '2027-01-09'],
      ['on_leave', '2027-01-10', '2027-02-10'],
      ['active', '2027-02-11', null],
    ]);
  });

  test('a first Section of someone who was too young', async () => {
    const id = await register(officer, bornOn(HANA, '2022-12-25'));
    await record(head, id, move(CHILDREN, '2027-01-10'));

    await callOff(head, id, 'section');

    expect(await periodsOf(head, id, 'section')).toEqual([]);
    await record(head, id, move(JUNIORS, '2026-12-25'));
    expect(await periodsOf(head, id, 'section')).toEqual([[JUNIORS, '2026-12-25', null]]);
  });

  test('but not without a reason, nor once it has begun, nor twice, nor for somebody else', async () => {
    const id = await member();
    await record(head, id, leave('2027-01-10'));
    const [plan] = await plannedFor(id);

    expect(await answerTo(head, id, { ...callingOff(plan.id), reason: null })).toEqual([
      ...[400, 'app.invalid_request'],
    ]);
    const nothing = [409, 'membership.nothing_planned'];
    expect(await answerTo(head, await member(), callingOff(plan.id))).toEqual(nothing);
    // The first minute of the day in Addis Ababa.
    system.clock.set('2027-01-09T21:00:00Z');
    expect(await answerTo(head, id, callingOff(plan.id))).toEqual(nothing);
    system.clock.set('2027-01-09T20:59:00Z');
    const answers = await whileChangesWait(system, 2, () => [
      answerTo(head, id, callingOff(plan.id)),
      answerTo(head, id, callingOff(plan.id)),
    ]);
    expect(answers.sort()).toEqual([[204], nothing]);
  });

  test('not by others, and not by an HR Head about themselves', async () => {
    const own = await member();
    await record(head, own, leave('2027-01-10'));
    const [plan] = await plannedFor(own);
    const almaz = await system.signInAsAdministrator();
    const { id, credentials } = await createUser(almaz, 'yonas', [{ role: 'hr_head' }]);
    await linkAccount(system, id, own);

    for (const browser of [
      await system.signIn(credentials),
      await signInWith(system, { role: 'hr_officer' }),
    ]) {
      expect(await answerTo(browser, own, callingOff(plan.id))).toEqual([403, 'app.no_access']);
    }
    expect((await possible(await system.signIn(credentials), own, TODAY)).planned).toEqual([]);
  });
});

describe('Special Regular that is still to come', () => {
  /** 20 years are over on 2027-06-01. */
  const planned = async () => {
    const id = await regularSince('2007-06-01');
    await record(head, id, toSpecialRegular('2027-07-01'));
    return id;
  };
  const categories = (id: string) => periodsOf(head, id, 'category');

  test('is called off by a termination, which says so first', async () => {
    const id = await planned();
    expect(await possible(head, id, TODAY)).toMatchObject({ endsSpecialRegular: ['terminated'] });

    await record(head, id, await termination(head, TODAY));

    expect(await categories(id)).toEqual([['regular', '2007-06-01', null]]);
    const { items } = (await head.get(`/api/people/${id}/timeline`)).body;
    expect(items.find(({ value }: { value: string }) => value === 'special_regular')).toMatchObject(
      { isReplaced: true, calledOff: { reason: null, decisionReference: null } },
    );
    on('2027-07-02');
    await record(head, id, readmission('2027-07-02'));
    expect(await standingOf(officer, id)).toMatchObject({
      ...{ category: 'regular', status: 'probation' },
    });
  });

  test('stays if the 20 years are full all the same', async () => {
    const id = await regularSince('2000-01-10');
    await record(head, id, toSpecialRegular('2027-07-01'), leave(TODAY, '2027-01-10'));
    expect(await possible(head, id, '2027-08-01')).toMatchObject({ endsSpecialRegular: [] });

    await record(
      head,
      id,
      suspension('2027-01-02', '2027-01-05'),
      await termination(head, '2027-08-01'),
    );

    expect(await categories(id)).toEqual([
      ['regular', '2000-01-10', '2027-06-30'],
      ['special_regular', '2027-07-01', null],
    ]);
  });

  test('goes with the readmission that it rests on', async () => {
    const id = await regularSince('2000-01-10');
    await record(
      head,
      id,
      await termination(head, TODAY),
      readmission('2027-01-10'),
      toSpecialRegular('2027-02-01'),
    );
    expect(await plannedFor(id)).toMatchObject([
      { kind: 'status', value: 'probation', endsSpecialRegular: true },
      { kind: 'category', value: 'special_regular', endsSpecialRegular: false },
    ]);

    await callOff(head, id, 'status');

    expect(await categories(id)).toEqual([['regular', '2000-01-10', null]]);
    expect(await statuses(id)).toEqual([
      ['active', '2000-01-10', '2026-12-19'],
      ['terminated', TODAY, null],
    ]);
  });

  test('once it has begun, no termination from before it is accepted', async () => {
    const id = await regularSince('2000-01-10');
    await record(head, id, toSpecialRegular('2026-12-10'));

    expect(await answerTo(head, id, await termination(head, '2010-01-01'))).toEqual([
      ...[409, 'membership.category_changed_later'],
    ]);
    expect(await answerTo(head, id, await termination(head, '2026-12-10'))).toEqual([204]);
  });
});

describe('until it begins, a planned change is only for HR Officers and HR Heads', () => {
  /** On leave until 20 January, but suspended from the 5th and in another Section from the 10th. */
  const planned = async () => {
    const id = await member(HANA, CHILD_FORM);
    await record(
      head,
      id,
      leave(TODAY, '2027-01-20'),
      suspension('2027-01-05', '2027-01-08'),
      move(JUNIORS, '2027-01-10'),
    );
    return id;
  };
  const seenBy = async (browser: TestClient, id: string) => ({
    statuses: await periodsOf(browser, id, 'status'),
    sections: await periodsOf(browser, id, 'section'),
    statusUntil: (await membershipOf(browser, id)).membership.statusUntil,
  });

  test.each([
    { role: 'system_administrator' },
    { role: 'records_officer' },
    { role: 'section_head', sectionId: CHILDREN },
  ] as { role: Role; sectionId?: string }[])('$role sees nothing of it', async (grant) => {
    const id = await planned();
    const browser = await signInWith(system, grant);

    // As if nothing were planned. The end of the leave is known, because the leave has begun.
    expect(await seenBy(browser, id)).toEqual({
      statuses: [
        ['on_leave', TODAY, '2027-01-20'],
        ['active', '2027-01-21', null],
      ],
      sections: [[CHILDREN, TODAY, null]],
      statusUntil: '2027-01-20',
    });

    on('2027-01-05');
    expect(await seenBy(browser, id)).toEqual({
      statuses: [
        ['on_leave', TODAY, '2027-01-04'],
        ['suspended', '2027-01-05', '2027-01-08'],
        ['active', '2027-01-09', null],
      ],
      sections: [[CHILDREN, TODAY, null]],
      statusUntil: '2027-01-08',
    });
  });

  test.each([{ role: 'hr_officer' }, { role: 'hr_head' }] as GrantDetails[])(
    '$role sees it',
    async (grant) => {
      const id = await planned();

      expect(await seenBy(await signInWith(system, grant), id)).toEqual({
        statuses: [
          ['on_leave', TODAY, '2027-01-04'],
          ['suspended', '2027-01-05', '2027-01-08'],
          ['active', '2027-01-09', null],
        ],
        sections: [
          [CHILDREN, TODAY, '2027-01-09'],
          [JUNIORS, '2027-01-10', null],
        ],
        statusUntil: '2027-01-04',
      });
    },
  );

  test('the search and the lists go by today', async () => {
    const id = await planned();
    const ofJuniors = await signInWith(system, { role: 'section_head', sectionId: JUNIORS });
    const ofChildren = await signInWith(system, { role: 'section_head', sectionId: CHILDREN });
    const found = async (browser: TestClient, filters: object) =>
      (await browser.post('/api/people/search', filters)).body.items.map(
        (person: { id: string }) => person.id,
      );

    expect(await found(officer, { status: 'suspended' })).toEqual([]);
    expect(await found(officer, { sectionId: JUNIORS })).toEqual([]);
    expect(await found(officer, { status: 'on_leave' })).toEqual([id]);
    expect(await found(ofJuniors, {})).toEqual([]);
    expect(await found(ofChildren, {})).toEqual([id]);
    expect((await ofJuniors.get(`/api/people/${id}`)).status).toBe(403);
  });

  test('a Form does not give it away, and does not call it off', async () => {
    const id = await member(YONAS, FIRST_SEMESTER);
    await record(head, id, await termination(head, '2027-01-10'));

    await fileForm(officer, id, PERMANENT_FORM);

    expect(await standingOf(officer, id)).toMatchObject({
      ...{ category: 'regular', status: 'active' },
    });
    expect(await periodsOf(officer, id, 'status')).toEqual([['active', TODAY, null]]);
    expect(await statuses(id)).toEqual([
      ['active', TODAY, '2027-01-09'],
      ['terminated', '2027-01-10', null],
    ]);
    await callOff(head, id, 'status');
    expect(await statuses(id)).toEqual([['active', TODAY, null]]);
  });

  test('a Form during a fixed Probation still ends it once the plan is called off', async () => {
    const id = await member(YONAS, TRANSFER);
    await fileForm(officer, id, PERMANENT_FORM);
    await record(head, id, await termination(head, '2027-02-01'));

    await callOff(head, id, 'status');

    expect(await statuses(id)).toEqual([
      ['probation', TODAY, '2027-03-19'],
      ['active', '2027-03-20', null],
    ]);
  });
});

test('the end of a planned readmission survives a Permanent Form', async () => {
  const id = await member(YONAS, FIRST_SEMESTER);
  await record(
    head,
    id,
    await termination(head, '2027-01-10'),
    readmission('2027-02-01', '2027-02-28'),
  );

  await fileForm(officer, id, PERMANENT_FORM);

  expect(await statuses(id)).toEqual([
    ['active', TODAY, '2027-01-09'],
    ['terminated', '2027-01-10', '2027-01-31'],
    ['probation', '2027-02-01', '2027-02-28'],
    ['active', '2027-03-01', null],
  ]);
});

test('a Section Head of the old Section only sees the move when it begins', async () => {
  const id = await member(HANA, CHILD_FORM);
  await record(head, id, move(YOUTH, '2027-01-10'));
  const ofChildren = await signInWith(system, { role: 'section_head', sectionId: CHILDREN });

  system.clock.set('2027-01-09T20:59:59Z');
  expect(await periodsOf(ofChildren, id, 'section')).toEqual([[CHILDREN, TODAY, null]]);
  system.clock.set('2027-01-09T21:00:00Z');
  expect((await ofChildren.get(`/api/people/${id}/timeline`)).status).toBe(403);
});
