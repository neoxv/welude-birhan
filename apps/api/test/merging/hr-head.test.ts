import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import { auditEntries } from '../support/audit.ts';
import type { TestClient } from '../support/client.ts';
import { corrected } from '../support/corrections.ts';
import {
  callOff,
  leave,
  linkAccount,
  move,
  periodsOf,
  readmission,
  record,
  signInAsHrHead,
  suspension,
  termination,
  toSpecialRegular,
} from '../support/decisions.ts';
import { ExampleImportModule } from '../support/example-import.ts';
import { importMember, PERMANENT_FORM, registerMember, standingOf } from '../support/membership.ts';
import { answer, answerFrom, comparisonOf, join, merge } from '../support/merging.ts';
import { bornOn, register, YONAS } from '../support/people.ts';
import { queryAsOwner } from '../support/postgres.ts';
import { startTestSystem, type TestSystem } from '../support/system.ts';
import { CHILDREN, createUser, signInWith, YOUTH } from '../support/users.ts';

/**
 * What nobody can bring onto their own record by way of a second record of themselves. Selam is an HR
 * Head and one of the two people. The HR Head who has to agree is somebody else.
 */

const ADULT = bornOn(YONAS, '1975-01-01');
const SOMEBODY_ELSE = { ...bornOn(YONAS, '1982-01-01'), givenName: 'Marta' };
let system: TestSystem;
let officer: TestClient;
let head: TestClient;
let selam: TestClient;
let selamsAccount: string;
beforeEach(async () => {
  system = await startTestSystem({ modules: [ExampleImportModule] });
  officer = await signInWith(system, { role: 'records_officer' });
  head = await signInAsHrHead(system);
  const { id, credentials } = await createUser(await system.signInAsAdministrator(), 'selam', [
    { role: 'hr_head' },
  ]);
  selamsAccount = id;
  selam = await system.signIn(credentials);
});
afterEach(() => system.stop());

const member = async () => (await registerMember(officer, ADULT, PERMANENT_FORM)).id;
/** Selam's own record and a second one, both of a Member. */
async function selamTwice() {
  const own = await member();
  await linkAccount(system, selamsAccount, own);
  return { own, double: await member() };
}
const refusal = async (...of: Parameters<typeof merge>) => {
  const { status, body } = await merge(...of);
  return [status, body.code];
};
const HR_HEAD_FIRST = [409, 'merging.hr_head_needed'];

describe('a decision about a second record of the one who recorded it', () => {
  test('waits for another HR Head, also if it is only planned', async () => {
    const { own, double } = await selamTwice();
    await record(selam, double, leave('2027-01-10'));

    expect(await refusal(officer, { kept: own, merged: double })).toEqual(HR_HEAD_FIRST);
    expect((await answer(selam, own, double)).status).toBe(403);
    const { question } = await comparisonOf(head, own, double);
    expect(question).toEqual({ isContested: false, because: ['own_decision'] });
    await answerFrom(head, own, double);
    await join(officer, { kept: own, merged: double });

    expect(await periodsOf(head, own, 'status')).toEqual([
      ['active', '2026-12-20', '2027-01-09'],
      ['on_leave', '2027-01-10', null],
    ]);
  });

  test('waits if it moved them to another Section', async () => {
    const own = await register(officer, ADULT);
    await linkAccount(system, selamsAccount, own);
    const double = await register(officer, ADULT);
    await record(selam, double, move(YOUTH, '2026-12-20'));
    expect(await refusal(officer, { kept: own, merged: double })).toEqual(HR_HEAD_FIRST);
    await answerFrom(head, own, double);
    await join(officer, { kept: own, merged: double });
    expect((await periodsOf(head, own, 'section')).at(-1)![0]).toBe(YOUTH);
  });

  test('waits if only the second record has a Membership', async () => {
    const own = await register(officer, ADULT);
    await linkAccount(system, selamsAccount, own);
    const double = await member();
    await record(selam, double, leave('2026-12-20'));
    expect(await refusal(officer, { kept: own, merged: double })).toEqual(HR_HEAD_FIRST);
    await answerFrom(head, own, double);
    await join(officer, { kept: own, merged: double });
    expect(await standingOf(officer, own)).toMatchObject({ status: 'on_leave' });
  });

  test.each(['status', 'section'] as const)('waits if it called off a plan (%s)', async (kind) => {
    const { own, double } = await selamTwice();
    await record(head, double, leave('2027-01-10'), move(YOUTH, '2027-01-10'));
    const pair = { kept: own, merged: double };
    expect((await comparisonOf(officer, own, double)).outcome.needsHrHead).toBe(false);
    await callOff(selam, double, kind);
    expect(await refusal(officer, pair)).toEqual(HR_HEAD_FIRST);
  });

  test('waits if it was a correction', async () => {
    const { own, double } = await selamTwice();
    await corrected(selam, double, { kind: 'paper_id', oldPaperId: 'A/1' });
    expect(await refusal(officer, { kept: own, merged: double })).toEqual(HR_HEAD_FIRST);
    expect((await comparisonOf(head, own, double)).question).toEqual({
      ...{ isContested: false, because: ['own_decision'] },
    });
    await answerFrom(head, own, double);
    await join(officer, { kept: own, merged: double });
  });

  test('waits if the account was linked only afterwards, or is no longer', async () => {
    const [own, double] = [await member(), await member()];
    // Selam decides about nobody before it is known who she is.
    await linkAccount(system, selamsAccount, await register(officer, SOMEBODY_ELSE));
    await record(selam, double, leave('2027-01-10'));
    expect((await comparisonOf(officer, own, double)).outcome.needsHrHead).toBe(false);

    await linkAccount(system, selamsAccount, own);
    expect(await refusal(officer, { kept: own, merged: double })).toEqual(HR_HEAD_FIRST);
    await linkAccount(system, selamsAccount, null);
    expect(await refusal(officer, { kept: own, merged: double })).toEqual(HR_HEAD_FIRST);
  });

  test('waits if nobody knows any more who recorded it', async () => {
    const [one, other] = [await member(), await member()];
    await record(head, other, leave('2027-01-10'));
    await queryAsOwner(system.database, 'UPDATE membership.decision SET recorded_by = NULL');
    expect(await refusal(officer, { kept: one, merged: other })).toEqual(HR_HEAD_FIRST);
  });

  test('is not told to the officer, and does not lead the list of the one concerned to it', async () => {
    const { own, double } = await selamTwice();
    await record(selam, double, leave('2027-01-10'));
    const seen = await comparisonOf(officer, own, double);
    expect(seen).toMatchObject({ question: null, outcome: { needsHrHead: true, standing: [] } });
    expect(JSON.stringify(seen)).not.toMatch(/own_decision|on_leave|2027-01/);
    expect((await comparisonOf(selam, own, double)).question).toBeNull();
  });
});

test('a decision by someone else, about either, needs no HR Head', async () => {
  const [one, other] = [await member(), await member()];
  await record(head, other, leave('2027-01-10'), move(YOUTH, '2027-01-10'));
  await callOff(head, other, 'section');
  await join(officer, { kept: one, merged: other });
});

describe('what Special Regular rests on', () => {
  const memberSince = async (joinedOn: string) => {
    const id = await register(officer, ADULT);
    await importMember(officer, id, joinedOn, PERMANENT_FORM);
    return id;
  };

  test('waits for an HR Head if it would change', async () => {
    const [long, short] = [await memberSince('2000-01-01'), await member()];
    const pair = { kept: short, merged: long };
    expect(await refusal(officer, pair)).toEqual(HR_HEAD_FIRST);
    expect((await comparisonOf(officer, long, short)).question).toBeNull();
    expect((await comparisonOf(head, long, short)).question).toEqual({
      ...{ isContested: false, because: ['regular_since'] },
    });
    await answerFrom(head, long, short);
    await join(officer, pair);
    expect(await periodsOf(officer, short, 'category')).toEqual([['regular', '2000-01-01', null]]);
  });

  test('is as it was if a Learner takes over the Membership', async () => {
    const learner = await register(officer, ADULT);
    await join(officer, { kept: learner, merged: await memberSince('2000-01-01') });
  });

  test('ends a plan that it no longer allows once the two are joined', async () => {
    const [one, other] = [await memberSince('2000-01-01'), await memberSince('2000-01-01')];
    await record(head, one, toSpecialRegular('2027-02-01'));
    await record(head, other, await termination(head, '2027-01-10'));
    await join(officer, { kept: one, merged: other });
    expect(await periodsOf(head, one, 'category')).toEqual([['regular', '2000-01-01', null]]);
    expect((await periodsOf(head, one, 'status')).at(-1)).toEqual([
      ...['terminated', '2027-01-10', null],
    ]);
  });
});

describe('once an HR Head has answered', () => {
  /** Both were looked at, with a plan of Selam's about her own double. */
  async function answered() {
    const { own, double } = await selamTwice();
    await record(selam, double, leave('2027-01-10'));
    await answerFrom(head, own, double);
    const pair = { kept: own, merged: double };
    return { own, double, pair, seen: await comparisonOf(officer, own, double) };
  }
  const LEAVE = ['on_leave', '2027-01-10', null];

  test('a plan of an HR Head who is neither changes nothing for the officer, and goes on', async () => {
    const { own, double, pair, seen } = await answered();
    await record(head, double, leave('2027-01-05'), move(YOUTH, '2027-01-05'));
    expect(await comparisonOf(officer, own, double)).toEqual(seen);
    await join(officer, pair, { state: seen.state });
    expect((await periodsOf(head, own, 'status')).at(-1)).toEqual(['on_leave', '2027-01-05', null]);
    expect((await periodsOf(head, own, 'section')).at(-1)![0]).toBe(YOUTH);
  });

  test('a plan of the one concerned changes nothing for the officer, and does not count', async () => {
    const { own, double, pair, seen } = await answered();
    // In the place of what the HR Head agreed to.
    await record(selam, double, leave('2027-01-05'), move(YOUTH, '2027-01-05'));
    expect(await comparisonOf(officer, own, double)).toEqual(seen);
    await join(officer, pair, { state: seen.state });
    expect((await periodsOf(head, own, 'status')).at(-1)).toEqual(LEAVE);
    expect(await periodsOf(head, own, 'section')).toHaveLength(1);
  });

  test('a plan that the one concerned called off is back', async () => {
    const { own, double } = await selamTwice();
    await record(head, double, leave('2027-01-10'), move(YOUTH, '2027-01-10'));
    await record(head, double, await termination(head, '2027-02-10'));
    // Selam has decided something, so that an answer is needed.
    await record(selam, double, move(CHILDREN, '2027-02-10'));
    await answerFrom(head, own, double);
    const seen = await comparisonOf(officer, own, double);
    await callOff(selam, double, 'status');
    await callOff(selam, double, 'status');
    await callOff(selam, double, 'section');
    await callOff(selam, double, 'section');
    expect(await comparisonOf(officer, own, double)).toEqual(seen);

    await join(officer, { kept: own, merged: double }, { state: seen.state });

    expect(await periodsOf(head, own, 'status')).toEqual([
      ['active', '2026-12-20', '2027-01-09'],
      ['on_leave', '2027-01-10', '2027-02-09'],
      ['terminated', '2027-02-10', null],
    ]);
    const sections = await periodsOf(head, own, 'section');
    expect(sections.slice(1)).toEqual([
      [YOUTH, '2027-01-10', '2027-02-09'],
      [CHILDREN, '2027-02-10', null],
    ]);
  });

  test('what others planned and called off in the meantime counts as they said it', async () => {
    const { own, double, pair } = await answered();
    const later = () =>
      system.clock.set(new Date(system.clock.now().getTime() + 60_000).toISOString());
    await record(selam, double, leave('2027-01-05'));
    later();
    await record(head, double, suspension('2027-01-07', '2027-03-01'));
    later();
    await record(head, double, await termination(head, '2027-02-10'));
    later();
    await callOff(head, double, 'status');
    await join(officer, pair);
    expect(await periodsOf(head, own, 'status')).toEqual([
      ['active', '2026-12-20', '2027-01-06'],
      ['suspended', '2027-01-07', '2027-03-01'],
      ['active', '2027-03-02', null],
    ]);
  });

  test('a plan that cannot follow without one that does not count is called off', async () => {
    const { own, double, pair, seen } = await answered();
    await record(selam, double, await termination(selam, '2027-02-10'));
    await record(head, double, readmission('2027-03-01'));
    await record(head, double, await termination(head, '2027-04-01'));
    expect(await comparisonOf(officer, own, double)).toEqual(seen);
    const { standing } = (await comparisonOf(head, own, double)).outcome;

    await join(officer, pair, { state: seen.state });

    // Nobody on leave is admitted again. But they can still leave the school.
    const after = [
      ['active', '2026-12-20', '2027-01-09'],
      ['on_leave', '2027-01-10', '2027-03-31'],
      ['terminated', '2027-04-01', null],
    ];
    expect(await periodsOf(head, own, 'status')).toEqual(after);
    expect(
      standing
        .filter(({ kind }) => kind === 'status')
        .map(({ value, startsOn, endsOn }) => [value, startsOn, endsOn]),
    ).toEqual(after);
    const { items } = (await head.get(`/api/people/${own}/timeline`)).body;
    expect(items.find(({ value }: { value: string }) => value === 'probation')).toMatchObject({
      isReplaced: true,
    });
  });

  test('a plan that was made and called off by the one concerned stays called off', async () => {
    const { own, double, pair } = await answered();
    await record(selam, double, move(YOUTH, '2027-01-05'));
    await callOff(selam, double, 'section');
    await join(officer, pair);
    expect(await periodsOf(head, own, 'section')).toHaveLength(1);
    expect((await periodsOf(head, own, 'status')).at(-1)).toEqual(LEAVE);
  });

  test('something that has begun is looked at again', async () => {
    const { double, pair } = await answered();
    await record(selam, double, move(YOUTH, '2026-12-20'));
    expect(await refusal(officer, pair)).toEqual(HR_HEAD_FIRST);
  });

  test('a plan that they did not see is looked at again on its day', async () => {
    const { double, pair } = await answered();
    await record(selam, double, move(YOUTH, '2027-01-05'));
    system.clock.set('2027-01-05T09:00:00Z');
    expect(await refusal(officer, pair)).toEqual(HR_HEAD_FIRST);
  });

  test('it does not hold if they turn out to be one of the two', async () => {
    const { own, double } = await selamTwice();
    await record(selam, double, leave('2027-01-10'));
    const { id, credentials } = await createUser(await system.signInAsAdministrator(), 'marta', [
      { role: 'hr_head' },
    ]);
    await linkAccount(system, id, await register(officer, SOMEBODY_ELSE));
    await answerFrom(await system.signIn(credentials), own, double);
    await linkAccount(system, id, double);
    expect(await refusal(officer, { kept: own, merged: double })).toEqual(HR_HEAD_FIRST);
  });

  test('it does not hold if only later somebody turns out to have decided about themselves', async () => {
    const own = await member();
    system.clock.set('2026-12-21T09:00:00Z');
    const double = await member();
    await linkAccount(system, selamsAccount, await register(officer, SOMEBODY_ELSE));
    await record(selam, double, leave('2027-01-10'));
    // Asked only because of the time as a Regular Member.
    await answerFrom(head, own, double);
    expect((await comparisonOf(officer, own, double)).outcome.needsHrHead).toBe(false);

    await linkAccount(system, selamsAccount, own);
    expect(await refusal(officer, { kept: own, merged: double })).toEqual(HR_HEAD_FIRST);
    await answerFrom(head, own, double);
    await join(officer, { kept: own, merged: double });
  });

  test('the log tells no Auditor what it was about', async () => {
    await answered();
    const [entry] = await auditEntries(system, 'merging.hr_head_answered');
    expect(entry!.changes).toEqual({ answer: { sensitive: true } });
  });
});
