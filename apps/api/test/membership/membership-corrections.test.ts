import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'vitest';
import { auditEntries } from '../support/audit.ts';
import type { TestClient } from '../support/client.ts';
import {
  answerToCorrection,
  correctable,
  corrected,
  correctionsOf,
  preview,
} from '../support/corrections.ts';
import {
  callOff,
  leave,
  periodsOf,
  possible,
  record,
  signInAsHrHead,
  signInAsPerson,
  termination,
  toSpecialRegular,
} from '../support/decisions.ts';
import { ExampleImportModule } from '../support/example-import.ts';
import {
  CHILD_FORM,
  CLERGY_FORM,
  FIRST_SEMESTER,
  HONORARY_FORM,
  importMember,
  membershipOf,
  PERMANENT_FORM,
  standingOf,
  TRANSFER,
} from '../support/membership.ts';
import { bornOn, register, YONAS } from '../support/people.ts';
import { answerFrom, join } from '../support/merging.ts';
import { importPeople, YONAS_ROW } from '../support/spreadsheets.ts';
import { startTestSystem, type TestSystem } from '../support/system.ts';
import { CHILDREN, signInAs, signInWith, YOUTH } from '../support/users.ts';

/**
 * An HR Head puts right what was copied wrongly from the papers of a Membership. Today is
 * 11 Tahsas 2019. The Ethiopian year 2018 began on 11 September 2025, and 2019 on the same day of 2026.
 */

const TODAY = '2026-12-20';
let system: TestSystem;
let officer: TestClient;
let head: TestClient;
beforeAll(async () => {
  system = await startTestSystem({ modules: [ExampleImportModule] });
  officer = await signInWith(system, { role: 'records_officer' });
  head = await signInAsHrHead(system);
});
beforeEach(() => system.clock.set(`${TODAY}T09:00:00Z`));
afterAll(() => system.stop());

let names = 0;
/** Someone whose Forms, with the days on which they were filed, are on record. */
async function member(
  birthday: string,
  ...forms: [filedOn: string, form: object][]
): Promise<string> {
  const letters = [...String((names += 1))].map((digit) => 'abcdefghij'[Number(digit)]).join('');
  const person = { ...bornOn(YONAS, birthday), fatherName: `Example${letters}` };
  const id = await register(officer, person);
  for (const [filedOn, form] of forms) await importMember(officer, id, filedOn, form);
  return id;
}
const membership = async (id: string) => (await membershipOf(head, id)).membership;

describe('the old paper ID', () => {
  test('is put right, and the old one stays in the history with the reason', async () => {
    const id = await member('1990-01-01', [TODAY, { ...PERMANENT_FORM, oldPaperId: 'A/17' }]);

    await corrected(head, id, {
      kind: 'paper_id',
      oldPaperId: 'A/71',
      reason: 'Two digits swapped',
    });

    expect(await membership(id)).toMatchObject({ oldPaperId: 'A/71' });
    const found = async (text: string) =>
      (await officer.post('/api/people/search', { text })).body.items.map(
        (item: { id: string }) => item.id,
      );
    expect([await found('A/71'), await found('A/17')]).toEqual([[id], []]);
    expect(await correctionsOf(head, id)).toEqual([
      {
        id: expect.any(String),
        kind: 'paper_id',
        recordedAt: expect.any(String),
        reason: 'Two digits swapped',
        changes: [{ field: 'oldPaperId', old: 'A/17', new: 'A/71' }],
      },
    ]);
  });

  test('that somebody else has is taken only after a second look at the paper', async () => {
    await member('1990-01-01', [TODAY, { ...PERMANENT_FORM, oldPaperId: 'B 12' }]);
    const id = await member('1990-01-01', [TODAY, PERMANENT_FORM]);
    const same = { kind: 'paper_id', oldPaperId: 'b/12' };

    expect(await answerToCorrection(head, id, same)).toEqual([409, 'membership.paper_id_in_use']);
    expect(await answerToCorrection(head, id, { ...same, isShared: true })).toEqual([204]);
  });

  test('can be taken away, but not replaced by itself', async () => {
    const id = await member('1990-01-01', [TODAY, { ...PERMANENT_FORM, oldPaperId: 'C/1' }]);
    const again = { kind: 'paper_id', oldPaperId: 'C/1' };

    expect(await answerToCorrection(head, id, again)).toEqual([
      ...[409, 'membership.nothing_corrected'],
    ]);
    await corrected(head, id, { kind: 'paper_id', oldPaperId: null });
    expect(await membership(id)).toMatchObject({ oldPaperId: null });
  });
});

describe('the days', () => {
  const dates = (joinedOn: string, regularSince: string | null = null) => ({
    ...{ kind: 'dates', joinedOn, regularSince },
  });

  test('of joining: what began then moves with it, and the Member Number stays', async () => {
    const id = await member('1990-01-01', ['2024-10-01', PERMANENT_FORM]);
    const { memberNumber } = await standingOf(head, id);
    expect(memberNumber).toMatch(/^A17/);

    await corrected(head, id, dates('2022-10-01'));

    expect(await membership(id)).toMatchObject({
      ...{ memberNumber, joinedOn: '2022-10-01', categorySince: '2022-10-01' },
      ...{ statusSince: '2022-10-01', forms: [{ type: 'permanent', filedOn: '2022-10-01' }] },
    });
    expect(await periodsOf(head, id, 'category')).toEqual([['regular', '2022-10-01', null]]);
    expect(await periodsOf(head, id, 'status')).toEqual([['active', '2022-10-01', null]]);
    expect((await correctionsOf(head, id))[0].changes).toEqual([
      { field: 'joinedOn', old: '2024-10-01', new: '2022-10-01' },
      { field: 'regularSince', old: '2024-10-01', new: '2022-10-01' },
    ]);
  });

  // 22 Tikimt 2019 and 21 Meskerem 2019: three months end on 21 Tir and on 20 Tahsas.
  test('of a transfer: the Probation ends three months after the right day', async () => {
    const id = await member('1990-01-01', ['2026-11-01', TRANSFER]);
    expect(await membership(id)).toMatchObject({ probationEndsOn: '2027-01-29' });

    await corrected(head, id, dates('2026-10-01'));

    expect(await membership(id)).toMatchObject({ probationEndsOn: '2026-12-29' });
  });

  test('of the Permanent Form: Probation lasts until it, and the years count from it', async () => {
    const id = await member(
      '1970-01-01',
      ['2005-10-01', FIRST_SEMESTER],
      ['2007-10-01', PERMANENT_FORM],
    );
    expect(await correctable(head, id)).toMatchObject({ regularSince: '2007-10-01' });
    expect(await possible(head, id, TODAY)).toMatchObject({ categories: [], regularYears: 19 });

    await corrected(head, id, dates('2005-10-01', '2006-10-01'));

    expect(await periodsOf(head, id, 'category')).toEqual([
      ['candidate', '2005-10-01', '2006-09-30'],
      ['regular', '2006-10-01', null],
    ]);
    expect(await periodsOf(head, id, 'status')).toEqual([
      ['probation', '2005-10-01', '2006-09-30'],
      ['active', '2006-10-01', null],
    ]);
    expect(await possible(head, id, TODAY)).toMatchObject({
      ...{ categories: ['special_regular'], regularYears: 20 },
    });
  });

  test('of someone who was a Child first, for which no paper had been copied', async () => {
    const id = await member('1990-01-01', ['2015-10-01', PERMANENT_FORM]);

    // Their 18th birthday was 23 Tahsas 2000.
    await corrected(head, id, dates('2000-10-01', '2015-10-01'));

    expect(await periodsOf(head, id, 'category')).toEqual([
      ['child', '2000-10-01', '2008-01-01'],
      ['candidate', '2008-01-02', '2015-09-30'],
      ['regular', '2015-10-01', null],
    ]);
    expect(await periodsOf(head, id, 'status')).toEqual([['active', '2000-10-01', null]]);
  });

  test('of someone who was a Candidate first: that has no proof', async () => {
    const id = await member('1980-01-01', ['2015-10-01', PERMANENT_FORM]);

    await corrected(head, id, dates('2013-10-01', '2015-10-01'));

    expect(await membership(id)).toMatchObject({
      forms: [
        { type: 'permanent', filedOn: '2015-10-01', completionVerified: true },
        { type: 'temporary', filedOn: '2013-10-01', completionVerified: false },
      ],
    });
    // And back, because they were Regular from the first day after all.
    await corrected(head, id, dates('2013-10-01', '2013-10-01'));
    expect(await membership(id)).toMatchObject({
      forms: [{ type: 'permanent', filedOn: '2013-10-01', completionVerified: true }],
    });
    expect(await periodsOf(head, id, 'status')).toEqual([['active', '2013-10-01', null]]);
  });

  test('that cannot be are refused, and nothing changes', async () => {
    const id = await member('1990-01-01', ['2015-10-01', PERMANENT_FORM]);
    await record(head, id, leave('2020-01-01', '2020-02-01'));
    const before = await membership(id);
    const answerTo = (...days: [string, string?]) =>
      answerToCorrection(head, id, dates(days[0], days[1] ?? null));

    expect(await answerTo('2026-12-21')).toEqual([400, 'membership.joined_in_future']);
    expect(await answerTo('2015-10-01', '2026-12-21')).toEqual([400, 'membership.not_yet']);
    expect(await answerTo('2015-10-01', '2014-10-01')).toEqual([
      ...[400, 'membership.regular_before_joining'],
    ]);
    expect(await answerTo('1993-10-01', '2015-10-01')).toEqual([400, 'membership.too_young']);
    expect(await answerTo('2000-10-01')).toEqual([400, 'membership.permanent_form_of_child']);
    // They were on leave before that.
    expect(await answerTo('2021-10-01')).toEqual([409, 'membership.later_rests']);
    expect(await answerTo('2015-10-01')).toEqual([409, 'membership.nothing_corrected']);
    const candidate = await member('1990-01-01', ['2025-10-01', FIRST_SEMESTER]);
    expect(await answerToCorrection(head, candidate, dates('2025-10-01', '2026-10-01'))).toEqual([
      ...[409, 'membership.never_regular'],
    ]);

    expect(await membership(id)).toEqual(before);
    expect(await correctionsOf(head, id)).toEqual([]);
  });

  test('leave a leave that has ended as it was', async () => {
    const id = await member('1990-01-01', ['2015-10-01', PERMANENT_FORM]);
    await record(head, id, leave('2020-01-01', '2020-02-01'));

    await corrected(head, id, dates('2014-10-01'));

    expect(await periodsOf(head, id, 'status')).toEqual([
      ['active', '2014-10-01', '2019-12-31'],
      ['on_leave', '2020-01-01', '2020-02-01'],
      ['active', '2020-02-02', null],
    ]);
  });

  test('that leave too few years for Special Regular', async () => {
    const regular = () => member('1970-01-01', ['2005-10-01', PERMANENT_FORM]);
    const [begun, planned] = [await regular(), await regular()];
    await record(head, begun, toSpecialRegular(TODAY));
    await record(head, planned, toSpecialRegular('2027-03-01'));

    // It has begun, so somebody has to look at it first.
    expect(await answerToCorrection(head, begun, dates('2010-10-01'))).toEqual([
      ...[409, 'membership.later_rests'],
    ]);
    // It is still to come, so it is called off like after any other decision.
    await corrected(head, planned, { ...dates('2010-10-01'), reason: 'Joined five years later' });

    expect((await possible(head, planned, TODAY)).planned).toEqual([]);
    const { items } = (await head.get(`/api/people/${planned}/timeline`)).body;
    expect(items.find((item: { value: string }) => item.value === 'special_regular')).toMatchObject(
      {
        ...{ isReplaced: true, calledOff: { reason: 'Joined five years later' } },
      },
    );
  });

  test('leave what is planned, if it can still follow', async () => {
    const id = await member('1990-01-01', ['2015-10-01', PERMANENT_FORM]);
    await record(head, id, leave('2027-01-10', '2027-02-01'));

    await corrected(head, id, dates('2014-10-01'));

    expect(await periodsOf(head, id, 'status')).toEqual([
      ['active', '2014-10-01', '2027-01-09'],
      ['on_leave', '2027-01-10', '2027-02-01'],
      ['active', '2027-02-02', null],
    ]);
    await callOff(head, id, 'status');
    expect(await periodsOf(head, id, 'status')).toEqual([['active', '2014-10-01', null]]);
  });
});

describe('the completed years as a Regular Member, before it is saved', () => {
  test('are told as they are and as they would be, and nothing is saved', async () => {
    // 21 Meskerem 1998: 21 years until 11 Tahsas 2019.
    const id = await member('1970-01-01', ['2005-10-01', PERMANENT_FORM]);
    const before = await membership(id);
    const years = (joinedOn: string, regularSince: string | null = null) =>
      preview(head, id, { kind: 'dates', joinedOn, regularSince });

    // Without "Regular since", it goes with the day of joining.
    expect(await years('2003-10-01')).toEqual({ regularYears: { old: 21, new: 23 } });
    expect(await years('2007-10-01')).toEqual({ regularYears: { old: 21, new: 19 } });
    expect(await years('2003-10-01', '2005-10-01')).toEqual({ regularYears: { old: 21, new: 21 } });
    expect(await years('2003-10-01', '2015-10-01')).toEqual({ regularYears: { old: 21, new: 11 } });
    expect(await preview(head, id, { kind: 'paper_id', oldPaperId: 'P/1' })).toEqual({
      regularYears: { old: 21, new: 21 },
    });

    expect(await membership(id)).toEqual(before);
    expect(await correctionsOf(head, id)).toEqual([]);
  });

  test('are lost with the Category', async () => {
    const id = await member(
      '1980-01-01',
      ['2005-10-01', FIRST_SEMESTER],
      ['2010-10-01', PERMANENT_FORM],
    );
    expect(await preview(head, id, { kind: 'taking_back' })).toEqual({
      regularYears: { old: 16, new: 0 },
    });
  });

  test('are refused like the correction itself', async () => {
    const id = await member('1990-01-01', ['2015-10-01', PERMANENT_FORM]);
    const tomorrow = { kind: 'dates', joinedOn: '2026-12-21' };
    expect(await preview(head, id, tomorrow)).toEqual([400, 'membership.joined_in_future']);
    expect(await preview(officer, id, tomorrow)).toEqual([403, 'app.no_access']);
    const unknown = await signInWith(system, { role: 'hr_head' });
    expect(await preview(unknown, id, tomorrow)).toEqual([403, 'app.no_access']);
    const learner = await member('1990-01-01');
    expect(await preview(head, learner, tomorrow)).toEqual([409, 'membership.not_a_member']);
  });
});

describe('a Form', () => {
  const formOf = async (id: string) => (await membership(id)).forms[0];
  const asForm = async (id: string, form: object) => ({
    ...{ kind: 'form', formId: (await formOf(id)).id, form },
  });

  test('without proof is verified once the proof is there', async () => {
    const unproven = { ...PERMANENT_FORM, completionVerified: false };
    const id = await member('1990-01-01', ['2015-10-01', unproven]);
    expect(await formOf(id)).toMatchObject({ completionVerified: false });

    await corrected(head, id, await asForm(id, PERMANENT_FORM));

    expect((await membership(id)).forms).toMatchObject([
      { type: 'permanent', filedOn: '2015-10-01', completionVerified: true },
    ]);
    expect((await correctionsOf(head, id))[0].changes).toEqual([
      { field: 'completionVerified', old: false, new: true },
    ]);
  });

  test('with other proof: clergy begin on a Probation of six months', async () => {
    const id = await member('1990-01-01', ['2026-10-01', PERMANENT_FORM]);

    await corrected(head, id, await asForm(id, CLERGY_FORM));

    expect(await membership(id)).toMatchObject({
      ...{ status: 'probation', statusUntil: '2027-03-29' },
      forms: [{ churchEducation: CLERGY_FORM.clergy.churchEducation }],
    });
  });

  // All were filed on 25 Hamle 2018. Three months end on 24 Tikimt, and six on 24 Tir.
  test.each([
    { was: 'a transfer', wrong: TRANSFER, is: 'clergy', right: CLERGY_FORM, until: '2027-02-01' },
    { was: 'clergy', wrong: CLERGY_FORM, is: 'a transfer', right: TRANSFER, until: '2026-11-03' },
    { was: 'a transfer', wrong: TRANSFER, is: 'a student', right: FIRST_SEMESTER, until: null },
  ])('of $was that is of $is: Probation as if filed so', async ({ wrong, right, until }) => {
    const filed = await member('1990-01-01', ['2026-08-01', right]);
    const id = await member('1990-01-01', ['2026-08-01', wrong]);

    await corrected(head, id, await asForm(id, right));

    expect((await membership(id)).probationEndsOn).toBe(until);
    expect(await periodsOf(head, id, 'status')).toEqual(await periodsOf(head, filed, 'status'));
    expect(await standingOf(head, id)).toMatchObject({ status: 'probation' });
  });

  test('of the wrong type gives the right Category, and leaves no trace of the wrong one', async () => {
    const id = await member('1990-01-01', ['2026-10-01', HONORARY_FORM]);
    const { memberNumber } = await standingOf(head, id);
    expect(await correctable(head, id)).toMatchObject({
      forms: [{ types: ['temporary', 'permanent', 'honorary'] }],
      takesBack: null,
    });

    await corrected(head, id, await asForm(id, FIRST_SEMESTER));

    expect(await standingOf(head, id)).toMatchObject({
      ...{ memberNumber, category: 'candidate', status: 'probation' },
    });
    expect((await membershipOf(officer, id)).canFile).toEqual(['permanent']);
    const { items, corrections } = (await head.get(`/api/people/${id}/timeline`)).body;
    expect(JSON.stringify(items)).not.toContain('honorary');
    expect(corrections[0].changes).toEqual(
      expect.arrayContaining([
        { field: 'category', old: 'honorary', new: 'candidate' },
        { field: 'type', old: 'honorary', new: 'temporary' },
        { field: 'decisionReference', old: 'MC/12/2019', new: null },
      ]),
    );
  });

  test('of a Child who has turned 18 since', async () => {
    const id = await member('2008-01-01', ['2020-10-01', HONORARY_FORM]);

    await corrected(head, id, await asForm(id, CHILD_FORM));

    // 22 Tahsas 2000, and 18 years later.
    expect(await periodsOf(head, id, 'category')).toEqual([
      ['child', '2020-10-01', '2025-12-30'],
      ['candidate', '2025-12-31', null],
    ]);
    expect(await periodsOf(head, id, 'status')).toEqual([['active', '2020-10-01', null]]);
  });

  test('that another Category followed keeps its type until that is taken back', async () => {
    const id = await member(
      '1990-01-01',
      ['2024-10-01', FIRST_SEMESTER],
      ['2025-10-01', PERMANENT_FORM],
    );
    const { forms } = await membership(id);
    const first = { kind: 'form', formId: forms[1].id };

    expect(await answerToCorrection(head, id, { ...first, form: HONORARY_FORM })).toEqual([
      ...[409, 'membership.other_form_not_possible'],
    ]);
    expect(await answerToCorrection(head, id, { ...first, form: TRANSFER })).toEqual([204]);
    // The one that was corrected does not count any more.
    expect(await answerToCorrection(head, id, { ...first, form: TRANSFER })).toEqual([
      ...[409, 'membership.other_form_not_possible'],
    ]);
  });
});

describe('a change of the Category that never happened', () => {
  const TAKING_BACK = { kind: 'taking_back' };

  test('by a Permanent Form: they are a Candidate on Probation again', async () => {
    const id = await member(
      '1990-01-01',
      ['2024-10-01', FIRST_SEMESTER],
      ['2025-10-01', PERMANENT_FORM],
    );
    expect(await correctable(head, id)).toMatchObject({
      ...{ blockedBy: null, kinds: ['paper_id', 'dates', 'form', 'taking_back'] },
      takesBack: { category: 'regular', becomes: 'candidate' },
    });

    await corrected(head, id, TAKING_BACK);

    expect(await periodsOf(head, id, 'category')).toEqual([['candidate', '2024-10-01', null]]);
    expect(await periodsOf(head, id, 'status')).toEqual([['probation', '2024-10-01', null]]);
    expect((await membership(id)).forms).toMatchObject([{ type: 'temporary' }]);
    expect((await membershipOf(officer, id)).canFile).toEqual(['permanent']);
    expect(await answerToCorrection(head, id, TAKING_BACK)).toEqual([
      ...[409, 'membership.nothing_to_take_back'],
    ]);
  });

  test('by a decision: Special Regular', async () => {
    const id = await member('1970-01-01', ['2005-10-01', PERMANENT_FORM]);
    await record(head, id, toSpecialRegular(TODAY));

    await corrected(head, id, TAKING_BACK);

    expect(await periodsOf(head, id, 'category')).toEqual([['regular', '2005-10-01', null]]);
    // And the right one can follow on the same day.
    await record(head, id, toSpecialRegular(TODAY));
    expect(await standingOf(head, id)).toMatchObject({ category: 'special_regular' });
  });

  test('is not taken back while a leave rests on it', async () => {
    const id = await member(
      '1990-01-01',
      ['2024-10-01', FIRST_SEMESTER],
      ['2025-10-01', PERMANENT_FORM],
    );
    await record(head, id, leave('2026-01-01', '2026-02-01'));

    expect(await answerToCorrection(head, id, TAKING_BACK)).toEqual([
      ...[409, 'membership.later_rests'],
    ]);
  });

  test('nor changes who has left', async () => {
    const id = await member(
      '1990-01-01',
      ['2024-10-01', FIRST_SEMESTER],
      ['2025-10-01', PERMANENT_FORM],
    );
    await record(head, id, await termination(head, '2026-05-01'));

    await corrected(head, id, TAKING_BACK);

    expect(await periodsOf(head, id, 'status')).toEqual([
      ['probation', '2024-10-01', '2026-04-30'],
      ['terminated', '2026-05-01', null],
    ]);
  });
});

describe('who may', () => {
  const PAPER_ID = { kind: 'paper_id', oldPaperId: 'Z/9' };

  test('only an HR Head, and only in their Section', async () => {
    const id = await member('1990-01-01', [TODAY, PERMANENT_FORM]);
    for (const role of ['system_administrator', 'records_officer', 'hr_officer'] as const) {
      const other = await signInAs(system, role);
      expect(await answerToCorrection(other, id, PAPER_ID)).toEqual([403, 'app.no_access']);
      expect((await other.get(`/api/people/${id}/membership/corrections`)).status).toBe(403);
    }
    const elsewhere = await signInAsHrHead(system, CHILDREN);
    expect(await answerToCorrection(elsewhere, id, PAPER_ID)).toEqual([403, 'app.no_access']);
    expect(
      (await head.get(`/api/people/${crypto.randomUUID()}/membership/corrections`)).status,
    ).toBe(404);
  });

  test.each([{ isStill: true }, { isStill: false }])(
    'nobody for themselves, linked still: $isStill',
    async ({ isStill }) => {
      const me = await member('1990-01-01', [TODAY, PERMANENT_FORM]);
      const myself = await signInAsPerson(system, me, { role: 'hr_head' }, isStill);

      expect(await correctable(myself, me)).toMatchObject({ blockedBy: 'own_record', kinds: [] });
      expect(await answerToCorrection(myself, me, PAPER_ID)).toEqual([403, 'app.no_access']);
      expect(await membership(me)).toMatchObject({ oldPaperId: null });
    },
  );

  test('nor an account that is linked to nobody', async () => {
    const id = await member('1990-01-01', [TODAY, PERMANENT_FORM]);
    const unknown = await signInWith(system, { role: 'hr_head' });
    expect(await correctable(unknown, id)).toMatchObject({ blockedBy: 'user_unknown' });
    expect(await answerToCorrection(unknown, id, PAPER_ID)).toEqual([403, 'app.no_access']);
  });

  test('a Learner has nothing to correct', async () => {
    const id = await member('1990-01-01');
    expect(await correctable(head, id)).toMatchObject({ blockedBy: null, kinds: [] });
    expect(await answerToCorrection(head, id, PAPER_ID)).toEqual([409, 'membership.not_a_member']);
  });

  test('and only those who may see decisions see what was corrected and why', async () => {
    const id = await member('2000-01-01', [TODAY, PERMANENT_FORM]);
    await corrected(head, id, { ...PAPER_ID, reason: 'A blot on the paper' });

    const views = async () =>
      (await auditEntries(system, 'membership.decision_details_viewed')).length;
    const before = await views();
    expect(await correctionsOf(await signInAs(system, 'hr_officer'), id)).toHaveLength(1);
    expect(await views()).toBe(before + 1);
    const { sectionId } = (await head.get(`/api/people/${id}`)).body;
    for (const other of [
      await signInAs(system, 'records_officer'),
      await signInAs(system, 'section_head', sectionId ?? YOUTH),
    ]) {
      const { body } = await other.get(`/api/people/${id}/timeline`);
      expect('corrections' in body).toBe(false);
    }
    // An Auditor learns who did it and about whom, but not what it was and why.
    const entry = (await auditEntries(system, 'membership.corrected')).at(-1)!;
    expect(entry).toMatchObject({
      ...{ person_id: id, record_type: 'membership.correction' },
      changes: { correction: { sensitive: true } },
    });
    expect(JSON.stringify(entry)).not.toMatch(/blot|Z\/9/);
  });
});

test('what was corrected stays with the person when two records are joined', async () => {
  const [kept, merged] = [
    await member('1990-01-01', ['2024-10-01', PERMANENT_FORM]),
    await member('1990-01-01', ['2024-11-01', PERMANENT_FORM]),
  ];
  await corrected(head, merged, { kind: 'dates', joinedOn: '2024-10-01' });

  await join(officer, { kept, merged });

  expect(await correctionsOf(head, kept)).toMatchObject([{ kind: 'dates' }]);
  await corrected(head, kept, { kind: 'dates', joinedOn: '2023-10-01' });
  expect(await periodsOf(head, kept, 'category')).toEqual([['regular', '2023-10-01', null]]);
});

describe('two Memberships that were joined, of which the later one is right', () => {
  /** Regular from 2008 until the day on which the later Membership began. */
  async function joinedWith(...later: Parameters<typeof member>[1][]) {
    const first = await member('1980-01-01', ['2015-10-01', PERMANENT_FORM]);
    await record(head, first, leave('2019-01-01'));
    const other = await member('1980-01-01', ...later);
    await answerFrom(head, other, first, { rightId: other });
    await join(officer, { kept: first, merged: other });
    return first;
  }
  const unproven = { completionVerified: false };
  const formFiledOn = async (id: string, day: string) =>
    (await membership(id)).forms.find(({ filedOn }: { filedOn: string }) => filedOn === day).id;
  const dates = (joinedOn: string, regularSince: string | null = null) => ({
    ...{ kind: 'dates', joinedOn, regularSince },
  });
  const twoForms = () =>
    joinedWith(['2020-10-01', { ...FIRST_SEMESTER, ...unproven }], ['2022-10-01', PERMANENT_FORM]);

  test.each([
    { began: 'a Temporary Form', form: FIRST_SEMESTER },
    { began: 'a Permanent Form', form: PERMANENT_FORM },
  ])('the proof of $began, with which that one began', async ({ form }) => {
    const id = await joinedWith(['2020-10-01', { ...form, ...unproven }]);
    const periods = async () => [
      await periodsOf(head, id, 'category'),
      await periodsOf(head, id, 'status'),
    ];
    const before = await periods();
    const formId = await formFiledOn(id, '2020-10-01');

    await corrected(head, id, { kind: 'form', formId, form });

    expect((await membership(id)).forms[0]).toMatchObject({ completionVerified: true });
    expect(await periods()).toEqual(before);
    expect((await correctionsOf(head, id))[0].changes).toEqual([
      { field: 'completionVerified', old: false, new: true },
    ]);
  });

  test('the Form with which that one began can have been another, until one follows', async () => {
    const id = await joinedWith(['2020-10-01', { ...FIRST_SEMESTER, ...unproven }]);
    const formId = await formFiledOn(id, '2020-10-01');
    // There is no older Category to which a later Membership could go back.
    expect(await correctable(head, id)).toMatchObject({
      ...{ takesBack: null, regularSince: null, laterMembershipFrom: '2020-10-01' },
      forms: [{ types: ['permanent'] }, { types: ['temporary', 'permanent', 'honorary'] }],
    });

    await corrected(head, id, { kind: 'form', formId, form: HONORARY_FORM });

    expect(await periodsOf(head, id, 'category')).toEqual([
      ['regular', '2015-10-01', '2020-09-30'],
      ['honorary', '2020-10-01', null],
    ]);
    expect((await periodsOf(head, id, 'status')).at(-1)).toEqual(['active', '2020-10-01', null]);
  });

  test('"Regular since" is that of the later one', async () => {
    const id = await twoForms();
    expect(await correctable(head, id)).toMatchObject({
      ...{ regularSince: '2022-10-01', laterMembershipFrom: '2020-10-01' },
    });

    await corrected(head, id, dates('2014-10-01', '2021-10-01'));

    expect(await periodsOf(head, id, 'category')).toEqual([
      ['regular', '2014-10-01', '2020-09-30'],
      ['candidate', '2020-10-01', '2021-09-30'],
      ['regular', '2021-10-01', null],
    ]);
  });

  test('the day on which the later one began stays, and the answer says so', async () => {
    const id = await twoForms();
    const answerTo = (...days: [string, string?]) =>
      answerToCorrection(head, id, dates(days[0], days[1] ?? null));
    const JOINED = [409, 'membership.joined_from_two'];

    // Before it began, on the same day, and joined only once it had begun.
    expect(await answerTo('2015-10-01', '2018-10-01')).toEqual(JOINED);
    expect(await answerTo('2015-10-01', '2020-10-01')).toEqual(JOINED);
    expect(await answerTo('2015-10-01', '2015-10-01')).toEqual(JOINED);
    expect(await answerTo('2020-10-01')).toEqual(JOINED);
    expect(await answerTo('2022-10-01', '2022-10-01')).toEqual(JOINED);
    const regular = await joinedWith(['2020-10-01', PERMANENT_FORM]);
    const moved = dates('2015-10-01', '2021-10-01');
    expect(await answerToCorrection(head, regular, moved)).toEqual(JOINED);
    expect(await answerToCorrection(head, regular, dates('2014-10-01', '2020-10-01'))).toEqual([
      ...[204],
    ]);
  });

  test('nothing begins with what was recorded for the older one on that day', async () => {
    const candidate = () =>
      member('1980-01-01', ['2015-10-01', FIRST_SEMESTER], ['2020-10-01', PERMANENT_FORM]);
    const regular = await member('1980-01-01', ['2015-10-01', PERMANENT_FORM]);
    await record(head, regular, leave('2020-10-01'));
    for (const first of [await candidate(), regular]) {
      const other = await member('1980-01-01', ['2020-10-01', HONORARY_FORM]);
      await answerFrom(head, first, other, { rightId: first });
      await join(officer, { kept: first, merged: other });

      expect(await correctable(head, first)).toMatchObject({ laterMembershipFrom: null });
      await corrected(head, first, dates('2014-10-01'));
      expect(await membership(first)).toMatchObject({ category: 'regular' });
    }
  });

  test('turning 18 stays where it was in each of them', async () => {
    const first = await member('2005-01-01', ['2015-10-01', HONORARY_FORM]);
    const other = await member('2005-01-01', ['2018-10-01', CHILD_FORM]);
    await answerFrom(head, other, first, { rightId: other });
    await join(officer, { kept: first, merged: other });
    const before = await periodsOf(head, first, 'category');
    expect(before.map(([category]) => category)).toEqual([...['honorary', 'child', 'candidate']]);

    await corrected(head, first, dates('2014-10-01'));

    expect(await periodsOf(head, first, 'category')).toEqual([
      ['honorary', '2014-10-01', '2018-09-30'],
      ...before.slice(1),
    ]);
  });
});

test('what an import had from the papers stays, where the correction is about something else', async () => {
  // A Probation after a transfer, which was meant to be longer than the rules say.
  const { ids } = await importPeople(officer, {
    ...{ ...YONAS_ROW, fatherName: 'Longer', category: 'Candidate', status: 'Probation' },
    ...{ yearJoined: '2019', statusUntil: '01/08/2019', completionVerified: 'No' },
    ...{ formerSchool: 'Example Sunday School, Adama', transferLetter: 'AD/17/2019' },
  });
  const id = ids[0]!;
  const { forms, probationEndsOn } = await membership(id);
  expect(probationEndsOn).toBe('2027-04-09');

  await corrected(head, id, {
    ...{ kind: 'form', formId: forms[0].id },
    form: { ...TRANSFER, letterReference: 'AD/71/2019' },
  });
  await corrected(head, id, { kind: 'dates', joinedOn: '2026-10-01' });

  expect(await membership(id)).toMatchObject({ joinedOn: '2026-10-01', probationEndsOn });
});
