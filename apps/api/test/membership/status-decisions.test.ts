import type { Status } from '@wbssms/shared/standing';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import type { TestClient } from '../support/client.ts';
import {
  activation,
  answerTo,
  leave,
  periodsOf,
  possible,
  readmission,
  record,
  signInAsHrHead,
  suspension,
  termination,
  terminationReason,
} from '../support/decisions.ts';
import {
  CHILD_FORM,
  fileForm,
  FIRST_SEMESTER,
  HONORARY_FORM,
  PERMANENT_FORM,
  registerMember,
  standingOf,
  TRANSFER,
} from '../support/membership.ts';
import { HANA, register, YONAS } from '../support/people.ts';
import { startTestSystem, type TestSystem } from '../support/system.ts';
import { signInWith } from '../support/users.ts';

/** Which Status can follow which. The clock is at 20 December 2026, and everyone joined on the 1st. */

const JOINED = '2026-12-01';
const TODAY = '2026-12-20';
let system: TestSystem;
let officer: TestClient;
let head: TestClient;
beforeAll(async () => {
  system = await startTestSystem({ now: `${JOINED}T09:00:00Z` });
  officer = await signInWith(system, { role: 'records_officer' });
  head = await signInAsHrHead(system);
});
afterAll(() => system.stop());

/** Someone who joined with this Form on the 1st. It is the 20th afterwards. */
async function member(form: object = PERMANENT_FORM, person: object = YONAS): Promise<string> {
  system.clock.set(`${JOINED}T09:00:00Z`);
  const { id } = await registerMember(officer, person, form);
  system.clock.set(`${TODAY}T09:00:00Z`);
  return id;
}

/** A Regular Member who has had this Status since the 10th. */
async function memberIn(status: Status): Promise<string> {
  const id = await member();
  if (status === 'active') return id;
  if (status === 'on_leave') await record(head, id, leave('2026-12-10'));
  if (status === 'suspended') await record(head, id, suspension('2026-12-10', '2027-02-01'));
  if (status === 'terminated') await record(head, id, await termination(head, '2026-12-10'));
  if (status === 'probation') {
    await record(head, id, await termination(head, '2026-12-05'), readmission('2026-12-10'));
  }
  expect((await standingOf(officer, id)).status).toBe(status);
  return id;
}

const decisionFor = async (status: Status) =>
  ({
    probation: readmission(TODAY),
    active: activation(TODAY),
    on_leave: leave(TODAY),
    suspended: suspension(TODAY, '2027-03-01'),
    terminated: await termination(head, TODAY),
  })[status];

/** The table of the spec. */
const allowed: Record<Status, Status[]> = {
  probation: ['active', 'terminated'],
  active: ['on_leave', 'suspended', 'terminated'],
  on_leave: ['active', 'suspended', 'terminated'],
  suspended: ['active', 'terminated'],
  terminated: ['probation'],
};
const statuses = Object.keys(allowed) as Status[];

describe('of all pairs, only those in the table of the spec are offered and accepted', () => {
  test.each(statuses.flatMap((from) => statuses.map((to) => ({ from, to }))))(
    '$from to $to',
    async ({ from, to }) => {
      const id = await memberIn(from);
      const before = await periodsOf(head, id, 'status');
      const offered = (await possible(head, id, TODAY)).statuses;

      const answer = await answerTo(head, id, await decisionFor(to));

      expect([...offered].sort()).toEqual([...allowed[from]].sort());
      if (allowed[from].includes(to)) {
        expect(answer).toEqual([204]);
        expect((await standingOf(officer, id)).status).toBe(to);
      } else {
        expect(answer).toEqual([409, 'membership.status_not_possible']);
        expect(await periodsOf(head, id, 'status')).toEqual(before);
      }
    },
  );
});

describe('Probation', () => {
  test('becomes Active only with a Permanent Form', async () => {
    const id = await member(FIRST_SEMESTER);

    expect((await possible(head, id, TODAY)).statuses).toEqual(['terminated']);
    expect(await answerTo(head, id, activation(TODAY))).toEqual([
      409,
      'membership.permanent_form_needed',
    ]);
  });

  test('of a transfer-in needs the Form too, once its three months are over', async () => {
    const id = await member(TRANSFER);
    system.clock.set('2027-06-01T09:00:00Z');

    expect(await answerTo(head, id, activation('2027-06-01'))).toEqual([
      409,
      'membership.permanent_form_needed',
    ]);
  });

  test('of a fixed length must have ended', async () => {
    const id = await member();
    await record(
      head,
      id,
      await termination(head, '2026-12-05'),
      readmission('2026-12-10', '2027-01-31'),
    );

    for (const day of [TODAY, '2027-01-31']) {
      expect((await possible(head, id, day)).statuses).toEqual(['terminated']);
      expect(await answerTo(head, id, activation(day))).toEqual([
        409,
        'membership.probation_not_over',
      ]);
    }
    expect(await periodsOf(head, id, 'status')).toEqual([
      ['active', '2026-12-01', '2026-12-04'],
      ['terminated', '2026-12-05', '2026-12-09'],
      ['probation', '2026-12-10', '2027-01-31'],
      ['active', '2027-02-01', null],
    ]);
  });

  test('of no fixed length ends when the HR Head says so, but lasts a day at least', async () => {
    const id = await memberIn('probation');

    expect(await answerTo(head, id, activation('2026-12-10'))).toEqual([
      409,
      'membership.probation_not_over',
    ]);
    expect(await answerTo(head, id, activation('2026-12-11'))).toEqual([204]);
  });

  test.each([
    ['a Child', CHILD_FORM, HANA],
    ['an Honorary Member', HONORARY_FORM, YONAS],
  ] as const)('of %s, who owes no Permanent Form, can end', async (_, form, person) => {
    const id = await member(form, person);
    await record(head, id, await termination(head, '2026-12-05'), readmission('2026-12-10'));

    expect(await answerTo(head, id, activation(TODAY))).toEqual([204]);
  });
});

describe('a Termination', () => {
  const reasons = [
    { code: 'death', reference: false, letter: false },
    { code: 'withdrawal', reference: false, letter: false },
    { code: 'heresy', reference: true, letter: false },
    { code: 'misconduct', reference: true, letter: false },
    { code: 'absence', reference: true, letter: false },
    { code: 'bylaw_violation', reference: true, letter: false },
    { code: 'transfer_out', reference: true, letter: true },
  ];

  test.each(reasons)('for $code asks for the references of the bylaw', async (row) => {
    const { code, reference, letter } = row;
    const id = await member();
    const bare = {
      ...{ kind: 'status', status: 'terminated', startsOn: TODAY },
      terminationReasonId: await terminationReason(head, code),
    };
    const wrongFields = async (decision: object) => {
      const { status, body } = await head.post(`/api/people/${id}/decisions`, decision);
      if (status === 204) return [];
      expect([status, body.code]).toEqual([400, 'membership.reference_needed']);
      return body.fields.map(({ path }: { path: string }) => path);
    };

    const needed = [
      ...(reference ? ['decisionReference'] : []),
      ...(letter ? ['letterReference'] : []),
    ];
    expect(await wrongFields(bare)).toEqual(needed);
    if (letter) {
      expect(await wrongFields({ ...bare, decisionReference: 'MC/1' })).toEqual([
        'letterReference',
      ]);
      expect(await wrongFields({ ...bare, letterReference: 'L/1' })).toEqual(['decisionReference']);
    }
    if (needed.length > 0) {
      const complete = { ...bare, decisionReference: 'MC/1', letterReference: 'L/1' };
      expect(await wrongFields(complete)).toEqual([]);
    }
    expect((await standingOf(officer, id)).status).toBe('terminated');
  });

  test('needs a reason that the list offers', async () => {
    const id = await member();
    const { terminationReasonId, ...without } = await termination(head, TODAY);

    expect(await answerTo(head, id, without)).toEqual([400, 'app.invalid_request']);
    const { lists } = (await head.get('/api/lists')).body;
    for (const wrong of [crypto.randomUUID(), lists.relationships[0].id]) {
      expect(await answerTo(head, id, { ...without, terminationReasonId: wrong })).toEqual([
        400,
        'settings.item_not_offered',
      ]);
    }
    expect(terminationReasonId).not.toBeUndefined();
  });
});

test.each([
  ['a suspension', 'endsOn'],
  ['a suspension', 'reason'],
  ['a suspension', 'decisionReference'],
  ['a readmission', 'decisionReference'],
])('%s without its %s is refused', async (what, field) => {
  const id = await memberIn(what === 'a suspension' ? 'active' : 'terminated');
  const complete =
    what === 'a suspension' ? suspension(TODAY, '2027-01-31') : readmission(TODAY, '2027-01-31');

  for (const value of [undefined, null, ' ']) {
    const { status, body } = await head.post(`/api/people/${id}/decisions`, {
      ...complete,
      [field]: value,
    });
    expect([status, body.code]).toEqual([400, 'app.invalid_request']);
    expect(new Set(body.fields.map(({ path }: { path: string }) => path))).toEqual(
      new Set([field]),
    );
  }
});

test('a readmission starts Probation and keeps the Member Number, the Category and the history', async () => {
  const id = await member();
  const { memberNumber } = await standingOf(officer, id);
  const forms = (await officer.get(`/api/people/${id}/membership`)).body.membership.forms;
  await record(head, id, await termination(head, '2026-12-05'));

  await record(head, id, readmission(TODAY));

  expect(await standingOf(officer, id)).toEqual({
    ...{ memberNumber, category: 'regular', status: 'probation', isLearner: false },
  });
  const { membership } = (await officer.get(`/api/people/${id}/membership`)).body;
  expect(membership).toMatchObject({ joinedOn: JOINED, forms, statusSince: TODAY });
  expect(await periodsOf(head, id, 'status')).toEqual([
    ['active', '2026-12-01', '2026-12-04'],
    ['terminated', '2026-12-05', '2026-12-19'],
    ['probation', '2026-12-20', null],
  ]);
});

test('a Candidate who is readmitted still owes the Permanent Form, which ends Probation', async () => {
  const id = await member(FIRST_SEMESTER);
  await record(
    head,
    id,
    await termination(head, '2026-12-05'),
    readmission('2026-12-10', '2026-12-31'),
  );
  system.clock.set('2027-01-10T09:00:00Z');
  expect((await standingOf(officer, id)).status).toBe('probation');
  expect(await answerTo(head, id, activation('2027-01-10'))).toEqual([
    409,
    'membership.permanent_form_needed',
  ]);

  await fileForm(officer, id, PERMANENT_FORM);

  expect(await standingOf(officer, id)).toMatchObject({ category: 'regular', status: 'active' });
});

test('nothing about a Membership can be decided for a Learner', async () => {
  const learner = await register(officer, YONAS);

  expect(await possible(head, learner, TODAY)).toMatchObject({ statuses: [], categories: [] });
  expect(await answerTo(head, learner, leave(TODAY))).toEqual([409, 'membership.not_a_member']);
});
