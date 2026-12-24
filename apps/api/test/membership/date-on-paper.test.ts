import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'vitest';
import { auditEntries } from '../support/audit.ts';
import type { TestClient } from '../support/client.ts';
import { corrected } from '../support/corrections.ts';
import { leave, periodsOf, record, signInAsHrHead, signInAsPerson } from '../support/decisions.ts';
import { checkOldDate, followUp } from '../support/follow-up.ts';
import {
  CHILD_FORM,
  file,
  fileForm,
  FIRST_SEMESTER,
  membershipOf,
  PERMANENT_FORM,
  registerMember,
  standingOf,
  TRANSFER,
} from '../support/membership.ts';
import { join } from '../support/merging.ts';
import { bornOn, register, YONAS } from '../support/people.ts';
import { check, commit, decide, peopleFile, REGULAR_ROW } from '../support/spreadsheets.ts';
import { startTestSystem, type TestSystem } from '../support/system.ts';
import { CHILDREN, signInWith } from '../support/users.ts';

/**
 * A Form counts from the date on the paper, which may reach the office long after that. Today is
 * 11 Tahsas 2019. The Ethiopian year 2019 began on 11 September 2026, and 2018 a year before.
 */

const TODAY = '2026-12-20';
let system: TestSystem;
let officer: TestClient;
let head: TestClient;
beforeAll(async () => {
  system = await startTestSystem();
  officer = await signInWith(system, { role: 'records_officer' });
  head = await signInAsHrHead(system);
});
beforeEach(() => system.clock.set(`${TODAY}T09:00:00Z`));
afterAll(() => system.stop());

let names = 0;
const someone = (birthday = '1990-01-01') => {
  const letters = [...String((names += 1))].map((digit) => 'abcdefghij'[Number(digit)]).join('');
  return { ...bornOn(YONAS, birthday), fatherName: `Example${letters}` };
};
const from = (filedOn: string, form: object) => ({ ...form, filedOn });
const answer = async (id: string, form: object) => {
  const { status, body } = await file(officer, id, form);
  return [status, body.code];
};
const membership = async (id: string) => (await membershipOf(head, id)).membership;

describe('the date on the paper', () => {
  test('decides the year in the Member Number, and since when somebody is a Member', async () => {
    const id = await register(officer, someone());
    // 21 Meskerem 2017.
    const memberNumber = await fileForm(officer, id, from('2024-10-01', PERMANENT_FORM));

    expect(memberNumber).toMatch(/^A17\d{4}$/);
    expect(await membership(id)).toMatchObject({
      ...{ joinedOn: '2024-10-01', categorySince: '2024-10-01', statusSince: '2024-10-01' },
      forms: [{ type: 'permanent', filedOn: '2024-10-01' }],
    });
  });

  test('is today if nothing is said', async () => {
    const id = await register(officer, someone());
    expect(await fileForm(officer, id, PERMANENT_FORM)).toMatch(/^A19/);
    expect(await membership(id)).toMatchObject({ joinedOn: TODAY });
  });

  test('counts for a newcomer who files it at once', async () => {
    const { id, memberNumber } = await registerMember(
      officer,
      someone(),
      from('2025-10-01', TRANSFER),
    );

    expect(memberNumber).toMatch(/^A18/);
    // Three months from 21 Meskerem to 20 Tahsas 2018, which are over.
    expect(await membership(id)).toMatchObject({
      ...{ status: 'probation', joinedOn: '2025-10-01', probationEndsOn: '2025-12-29' },
    });
  });

  test('of a Permanent Form is since when they are Regular, and when Probation ended', async () => {
    const id = await register(officer, someone());
    await fileForm(officer, id, from('2024-10-01', FIRST_SEMESTER));
    await fileForm(officer, id, from('2025-10-01', PERMANENT_FORM));

    expect(await periodsOf(head, id, 'category')).toEqual([
      ['candidate', '2024-10-01', '2025-09-30'],
      ['regular', '2025-10-01', null],
    ]);
    expect(await periodsOf(head, id, 'status')).toEqual([
      ['probation', '2024-10-01', '2025-09-30'],
      ['active', '2025-10-01', null],
    ]);
  });

  test('may be from a time when an adult was a child', async () => {
    const id = await register(officer, someone());
    expect((await membershipOf(officer, id)).canFile).toEqual([
      ...['child', 'temporary', 'permanent', 'honorary'],
    ]);

    expect(await answer(id, CHILD_FORM)).toEqual([400, 'membership.child_form_of_adult']);
    await fileForm(officer, id, from('2005-10-01', CHILD_FORM));
    expect((await membershipOf(officer, id)).canFile).toEqual(['permanent']);
    await fileForm(officer, id, from('2010-10-01', PERMANENT_FORM));

    expect(await standingOf(officer, id)).toMatchObject({ category: 'regular', status: 'active' });
  });

  test('is refused in the future, before the age for it, and before what is on record', async () => {
    const learner = await register(officer, someone());
    expect(await answer(learner, from('2026-12-21', PERMANENT_FORM))).toEqual([
      ...[400, 'membership.joined_in_future'],
    ]);
    expect(await answer(learner, from('2005-10-01', PERMANENT_FORM))).toEqual([
      ...[400, 'membership.permanent_form_of_child'],
    ]);
    expect(await answer(learner, from('1992-10-01', CHILD_FORM))).toEqual([
      ...[400, 'membership.too_young'],
    ]);
    await fileForm(officer, learner, from('2025-10-01', FIRST_SEMESTER));
    expect(await answer(learner, from('2025-09-30', PERMANENT_FORM))).toEqual([
      ...[400, 'membership.before_joining'],
    ]);
    expect(await standingOf(officer, learner)).toMatchObject({ category: 'candidate' });
  });
});

describe('a Form without proof of the completion', () => {
  const unproven = (form: object) => ({ ...form, completionVerified: false });

  test.each([
    { name: 'Temporary', form: FIRST_SEMESTER, category: 'candidate' },
    { name: 'Permanent', form: PERMANENT_FORM, category: 'regular' },
  ])('is filed if it is old, as not verified ($name)', async ({ form, category }) => {
    const id = await register(officer, someone());
    // The last day of 2018.
    await fileForm(officer, id, from('2026-09-10', unproven(form)));
    const newcomer = await registerMember(officer, someone(), from('2026-09-10', unproven(form)));

    for (const one of [id, newcomer.id]) {
      expect(await membership(one)).toMatchObject({
        category,
        forms: [{ completionVerified: false }],
      });
      // The HR Head looks at the paper anyway.
      expect((await followUp(head, 'old-dates')).items).toContainEqual(
        expect.objectContaining({ id: one }),
      );
    }
  });

  test.each([FIRST_SEMESTER, PERMANENT_FORM])('is refused if it is new (%o)', async (form) => {
    const id = await register(officer, someone());
    // Today, and the first day of 2019.
    for (const paper of [unproven(form), from('2026-09-11', unproven(form))]) {
      const answers = [
        [await file(officer, id, paper), 'completionVerified'],
        [
          await officer.post('/api/members', { ...someone(), form: paper }),
          'form.completionVerified',
        ],
      ] as const;
      for (const [{ status, body }, path] of answers) {
        expect([status, body.code]).toEqual([400, 'membership.proof_needed']);
        expect(body.fields.map((field: { path: string }) => field.path)).toEqual([path]);
      }
    }
    expect(await membership(id)).toBeNull();
  });
});

describe('a date in an earlier Ethiopian year', () => {
  /** The person as they are on the list, if they are on it. */
  const onList = async (browser: TestClient, id: string) =>
    (await followUp(browser, 'old-dates')).items.find((item: { id: string }) => item.id === id);

  test('is looked at by an HR Head afterwards, and nothing waits for it', async () => {
    const id = await register(officer, someone());
    // The last day of 2018.
    await fileForm(officer, id, from('2026-09-10', FIRST_SEMESTER));
    expect(await standingOf(officer, id)).toMatchObject({ category: 'candidate' });

    const { forms, blockedBy } = await onList(head, id);
    expect({ forms, blockedBy }).toEqual({
      forms: [
        { id: expect.any(String), type: 'temporary', filedOn: '2026-09-10', recordedOn: TODAY },
      ],
      blockedBy: null,
    });
    const [form] = forms;
    expect((await checkOldDate(head, form.id)).status).toBe(204);

    expect(await onList(head, id)).toBeUndefined();
    expect((await checkOldDate(head, form.id)).body.code).toBe('membership.nothing_to_check');
    expect(await auditEntries(system, 'membership.old_date_checked')).toMatchObject([
      { person_id: id, record_id: form.id },
    ]);
  });

  test('and no other: not one of this year, nor today', async () => {
    const [recent, today] = [
      await register(officer, someone()),
      await register(officer, someone()),
    ];
    await fileForm(officer, recent, from('2026-09-11', PERMANENT_FORM));
    await fileForm(officer, today, PERMANENT_FORM);
    expect([await onList(head, recent), await onList(head, today)]).toEqual([undefined, undefined]);
  });

  test('also from an import, for somebody who was on record already', async () => {
    const learner = await register(officer, {
      ...{ givenName: 'Meron', fatherName: 'Kebede', grandfatherName: 'Assefa' },
      personal: { gender: 'female', birthDate: { date: '1996-10-20', precision: 'day' } },
      contact: { phones: ['0944000001'] },
    });
    const row = { ...REGULAR_ROW, regularSince: '2012' };
    const { id: batch } = await check(
      officer,
      peopleFile(row, { ...row, givenName: 'Brandnew', phone: '0944000002' }),
    );
    await decide(officer, batch, 2, 'same');
    await decide(officer, batch, 3, 'other');
    expect(await commit(officer, batch)).toMatchObject({ commit: { rows: 2, registered: 1 } });

    // When they joined, and since when they are Regular. Of the newcomer nothing was known before.
    const { forms } = await onList(head, learner);
    expect(forms.map(({ type }: { type: string }) => type)).toEqual(['temporary', 'permanent']);
    const { items } = await followUp(head, 'old-dates');
    expect(JSON.stringify(items)).not.toContain('Brandnew');
  });

  test('is not checked by the one whose Form it is, nor by an account linked to nobody', async () => {
    const me = await register(officer, someone());
    await fileForm(officer, me, from('2025-10-01', PERMANENT_FORM));
    const unknown = await signInWith(system, { role: 'hr_head' });
    const { forms, blockedBy } = await onList(unknown, me);
    expect(blockedBy).toBe('user_unknown');
    const [{ id: formId }] = forms;
    expect((await checkOldDate(unknown, formId)).status).toBe(403);

    const myself = await signInAsPerson(system, me, { role: 'hr_head' }, false);
    expect(await onList(myself, me)).toMatchObject({ blockedBy: 'own_record' });
    expect((await checkOldDate(myself, formId)).status).toBe(403);
    expect((await checkOldDate(officer, formId)).status).toBe(403);
    const elsewhere = await signInAsHrHead(system, CHILDREN);
    expect((await checkOldDate(elsewhere, formId)).status).toBe(403);
    expect(await onList(head, me)).toBeDefined();
  });

  test('is settled when an HR Head corrects it', async () => {
    const id = await register(officer, someone());
    await fileForm(officer, id, from('2024-10-01', PERMANENT_FORM));

    await corrected(head, id, { kind: 'dates', joinedOn: '2025-10-01' });

    expect(await onList(head, id)).toBeUndefined();
  });

  test('stays on the list when two records are joined', async () => {
    const person = someone();
    const kept = await register(officer, person);
    const merged = await register(officer, person);
    await fileForm(officer, merged, from('2025-10-01', PERMANENT_FORM));

    await join(officer, { kept, merged });

    expect((await onList(head, kept)).forms).toHaveLength(1);
  });

  test('does not stop what an HR Head records in the meantime', async () => {
    const id = await register(officer, someone());
    await fileForm(officer, id, from('2024-10-01', PERMANENT_FORM));
    await record(head, id, leave('2025-01-01', '2025-02-01'));
    expect((await periodsOf(head, id, 'status'))[1]).toEqual([
      ...['on_leave', '2025-01-01', '2025-02-01'],
    ]);
  });
});
