import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'vitest';
import {
  attendanceAt,
  close,
  closeSession,
  createProgram,
  createSession,
  openSession,
} from '../support/attendance.ts';
import { auditEntries } from '../support/audit.ts';
import { cardOf, codesOf, print } from '../support/cards.ts';
import type { TestClient } from '../support/client.ts';
import { signInAsPerson } from '../support/decisions.ts';
import { comeBack, depart, departuresOf, takeBack } from '../support/departures.ts';
import { familyOf, guardedBy, registerWithGuardian, tie } from '../support/family.ts';
import { listed as onList } from '../support/follow-up.ts';
import { file, membershipOf, PERMANENT_FORM, registerMember } from '../support/membership.ts';
import { comparisonOf, join, merge } from '../support/merging.ts';
import { bornOn, HANA, register, YONAS } from '../support/people.ts';
import { counts, totals } from '../support/reports.ts';
import { found } from '../support/searching.ts';
import { check, decide, peopleFile, REGULAR_ROW, tryToCommit } from '../support/spreadsheets.ts';
import { startTestSystem, type TestSystem } from '../support/system.ts';
import { ADULTS } from '../support/settings.ts';
import { signInWith, YOUTH } from '../support/users.ts';

/**
 * A Learner who has left the school or died, which no Status can say. Everyone is registered on
 * 20 December 2026, and what is recorded is recorded a week later.
 */

const REGISTERED = '2026-12-20';
const LEFT = '2026-12-23';
const TODAY = '2026-12-27';
let system: TestSystem;
let officer: TestClient;
let records: TestClient;
beforeAll(async () => {
  system = await startTestSystem();
  officer = await signInWith(system, { role: 'hr_officer' });
  records = await signInWith(system, { role: 'records_officer' });
});
const goTo = (day: string) => system.clock.set(`${day}T09:00:00Z`);
beforeEach(() => goTo(REGISTERED));
afterAll(() => system.stop());

let names = 0;
/** 19 years old, and like nobody else. */
const someone = (details: object = YONAS) => {
  const letters = [...String((names += 1))].map((digit) => 'abcdefghij'[Number(digit)]).join('');
  return { ...details, fatherName: `Example${letters}` };
};
const learner = (details?: object) => register(records, someone(details));
const learnerWho = async (kind: 'left' | 'died', details?: object) => {
  const id = await learner(details);
  goTo(TODAY);
  expect(await depart(officer, id, LEFT, kind)).toEqual([204]);
  return id;
};
const profile = async (id: string) => (await officer.get(`/api/people/${id}`)).body;
const learnersOn = async (day: string) => counts((await totals(officer, day)).total)[2];

describe('a Learner who has left', () => {
  test('is a former Learner from that day on, and out of the totals', async () => {
    const id = await learner();
    goTo(TODAY);
    const before = await learnersOn(TODAY);

    expect(await depart(officer, id, LEFT)).toEqual([204]);

    expect(await profile(id)).toMatchObject({ isLearner: false, isFormerLearner: true });
    expect(await learnersOn(TODAY)).toBe(before! - 1);
    expect(await learnersOn(LEFT)).toBe(before! - 1);
    expect(await learnersOn('2026-12-22')).toBe(before);
    const { fatherName } = await profile(id);
    expect(await found(records, { text: fatherName, kind: 'learner' })).toEqual([]);
    expect(await found(records, { text: fatherName, kind: 'former_learner' })).toEqual(['Yonas']);
    expect(await found(records, { text: fatherName })).toEqual(['Yonas']);
  });

  test('has it in their history, with the reason for those who may see decisions', async () => {
    const id = await learnerWho('left');

    expect(await departuresOf(officer, id)).toMatchObject([
      { kind: 'left', startsOn: LEFT, reason: 'Told us at the gate', return: null, mistake: null },
    ]);
    expect(await departuresOf(records, id)).toBeUndefined();
    // The log tells an Auditor no more than of any decision.
    const [entry] = (await auditEntries(system, 'membership.decision_recorded')).filter(
      ({ person_id }) => person_id === id,
    );
    expect(entry!.record_type).toBe('membership.decision');
    expect(JSON.stringify(entry)).not.toMatch(/left|gate|2026-12-23/);
  });

  test('is on the Roster until then, and not checked in after it', async () => {
    const id = await learner({ ...YONAS, givenName: 'Gone' });
    const [card] = await codesOf(officer, id);
    const programId = await createProgram(system, 'Choir', [YOUTH]);
    const before = await openSession(officer, programId);
    await closeSession(officer, before);
    goTo(TODAY);
    const after = await createSession(officer, programId, { date: TODAY });
    expect(await attendanceAt(officer, after)).toHaveProperty('Gone');

    await depart(officer, id, LEFT);

    expect(await attendanceAt(officer, after)).not.toHaveProperty('Gone');
    expect(await attendanceAt(officer, before)).toHaveProperty('Gone', 'absent');
    const at = `/api/attendance/sessions/${after}`;
    await officer.post(`${at}/open`);
    const byName = await officer.post(`${at}/check-ins`, { personId: id, reason: 'forgotten' });
    expect([byName.status, byName.body.code]).toEqual([409, 'attendance.learner_has_left']);
    expect((await officer.post(`${at}/scans`, { text: card })).body).toMatchObject({
      ...{ outcome: 'refused', reason: 'learner_has_left', person: { id } },
    });
    expect((await close(officer, after)).status).toBe(200);
    expect(await attendanceAt(officer, after)).not.toHaveProperty('Gone');
  });

  test('has no card to print, files no Form, and is on no follow-up list', async () => {
    const head = await signInWith(system, { role: 'hr_head' });
    // 32 years old, in the Section for those until 30.
    const id = await learner({ ...bornOn(YONAS, '1994-06-01'), sectionId: YOUTH });
    expect(await onList(head, 'sections')).toContain(id);
    goTo(TODAY);

    await depart(officer, id, LEFT);

    expect(await onList(head, 'sections')).not.toContain(id);
    expect((await cardOf(officer, id)).canPrint).toBe(false);
    expect((await print(officer, [id])).status).toBe(409);
    expect((await membershipOf(records, id)).canFile).toEqual([]);
    const { status, body } = await file(records, id, PERMANENT_FORM);
    expect([status, body.code]).toEqual([409, 'membership.learner_has_left']);
  });

  test('does not become a Member by an import', async () => {
    const { givenName, fatherName, grandfatherName } = REGULAR_ROW as Record<string, string>;
    const id = await register(records, {
      ...bornOn(YONAS, '1996-10-20'),
      ...{ givenName, fatherName, grandfatherName, contact: { phones: ['0944000001'] } },
    });
    goTo(TODAY);
    await depart(officer, id, LEFT);
    const { id: batch } = await check(records, peopleFile(REGULAR_ROW));
    await decide(records, batch, 2, 'same');

    const { body } = await tryToCommit(records, batch, [2]);

    expect(body.waiting).toMatchObject([{ number: 2, state: 'error' }]);
    const { items } = (await records.get(`/api/import/batches/${batch}/rows?page=1`)).body;
    expect(items[0].problems).toMatchObject([{ code: 'membership.learner_has_left' }]);
    expect(await profile(id)).toMatchObject({ memberNumber: null, isFormerLearner: true });
  });

  test('can come back, and the time in between stays on record', async () => {
    const id = await learnerWho('left');
    const away = await learnersOn(TODAY);

    expect(await comeBack(officer, id, '2026-12-26')).toEqual([204]);

    expect(await profile(id)).toMatchObject({ isLearner: true, isFormerLearner: false });
    expect(await learnersOn(TODAY)).toBe(away! + 1);
    expect(await learnersOn('2026-12-25')).toBe(away);
    expect((await membershipOf(records, id)).canFile).toContain('permanent');
    expect(await depart(officer, id, '2026-12-25')).toEqual([400, 'people.before_return']);
    expect(await depart(officer, id, TODAY)).toEqual([204]);
    expect(await departuresOf(officer, id)).toMatchObject([
      { startsOn: TODAY, return: null },
      { startsOn: LEFT, return: { startsOn: '2026-12-26', reason: 'Is here again' } },
    ]);
  });

  test('was here all the time if it was a mistake', async () => {
    const id = await learnerWho('died');

    expect(await takeBack(officer, id)).toEqual([204]);

    expect(await profile(id)).toMatchObject({ isLearner: true, isFormerLearner: false });
    expect(await departuresOf(officer, id)).toMatchObject([
      { kind: 'died', mistake: { reason: 'It was somebody else' } },
    ]);
    expect(await takeBack(officer, id)).toEqual([409, 'people.has_not_left']);
    expect(await depart(officer, id, LEFT)).toEqual([204]);
  });
});

describe('a Learner who has died', () => {
  test('does not come back, and answers for no child any more', async () => {
    const parent = await learner(bornOn(YONAS, '1985-01-01'));
    const child = await register(records, { ...someone(HANA), ...guardedBy(parent) });
    goTo(TODAY);
    expect(await onList(records, 'guardians')).not.toContain(child);

    await depart(officer, parent, LEFT, 'died');

    expect(await onList(records, 'guardians')).toContain(child);
    expect((await familyOf(records, child)).relatives).toMatchObject([{ hasDied: true }]);
    expect(await comeBack(officer, parent, TODAY)).toEqual([409, 'people.has_died']);
    const other = await learner(HANA);
    const refused = await tie(records, other, 'Parent', parent, true);
    expect([refused.status, refused.body.code]).toEqual([400, 'family.guardian_dead']);
  });

  test('needs no guardian any more, while one who left stays a parent', async () => {
    const parent = await learner(bornOn(YONAS, '1985-01-01'));
    const child = await register(records, { ...someone(HANA), ...guardedBy(parent) });
    goTo(TODAY);
    await depart(officer, parent, LEFT);
    expect(await onList(records, 'guardians')).not.toContain(child);
    await takeBack(officer, parent);
    await depart(officer, parent, LEFT, 'died');
    expect(await onList(records, 'guardians')).toContain(child);

    await depart(officer, child, LEFT, 'died');

    expect(await onList(records, 'guardians')).not.toContain(child);
  });
});

test('someone who had left can be recorded as having died since', async () => {
  const id = await learnerWho('left');

  expect(await depart(officer, id, '2026-12-22', 'died')).toEqual([400, 'people.before_return']);
  expect(await depart(officer, id, TODAY, 'died')).toEqual([204]);

  expect(await comeBack(officer, id, TODAY)).toEqual([409, 'people.has_died']);
  // Only the last one was a mistake.
  expect(await takeBack(officer, id)).toEqual([204]);
  expect(await profile(id)).toMatchObject({ isFormerLearner: true });
  expect(await comeBack(officer, id, TODAY)).toEqual([204]);
});

describe('is refused', () => {
  test('for whoever is no Learner, or has left already', async () => {
    const { id: member } = await registerMember(records, someone(), PERMANENT_FORM);
    const { guardian } = await registerWithGuardian(records, someone(HANA));
    const id = await learnerWho('left');

    expect(await depart(officer, member, TODAY)).toEqual([409, 'people.not_a_learner']);
    expect(await depart(officer, guardian, TODAY)).toEqual([409, 'people.not_a_learner']);
    expect(await depart(officer, id, TODAY)).toEqual([409, 'people.has_left_already']);
    expect(await comeBack(officer, member, TODAY)).toEqual([409, 'people.has_not_left']);
  });

  test('for a day to come, before the registration, or not after they left', async () => {
    const id = await learner();
    goTo(TODAY);

    expect(await depart(officer, id, '2026-12-28')).toEqual([400, 'people.day_in_future']);
    expect(await depart(officer, id, '2026-12-19')).toEqual([400, 'people.before_registration']);
    await depart(officer, id, LEFT);
    expect(await comeBack(officer, id, LEFT)).toEqual([400, 'people.not_after_leaving']);
    expect(await comeBack(officer, id, '2026-12-28')).toEqual([400, 'people.day_in_future']);
  });

  test.for(['records_officer', 'hr_head', 'section_head', 'auditor'] as const)(
    'to the %s',
    async (role) => {
      const id = await learner();
      const user = await signInWith(system, {
        role,
        ...(role === 'section_head' && { sectionId: YOUTH }),
      });
      const no = [403, 'app.no_access'];
      expect(await depart(user, id, REGISTERED)).toEqual(no);
      expect(await comeBack(user, id, REGISTERED)).toEqual(no);
      expect(await takeBack(user, id)).toEqual(no);
    },
  );

  test('to an HR Officer of another Section, and about themselves', async () => {
    const id = await learner();
    const other = await signInWith(system, { role: 'hr_officer', sectionId: ADULTS });
    expect(await depart(other, id, REGISTERED)).toEqual([403, 'app.no_access']);
    const self = await signInAsPerson(system, id, { role: 'hr_officer' });
    expect(await depart(self, id, REGISTERED)).toEqual([403, 'app.own_record']);
  });
});

describe('joining two records', () => {
  test('waits while only one of them has left', async () => {
    const [kept, merged] = [await learner(), await learner()];
    goTo(TODAY);
    await depart(officer, merged, LEFT);

    expect((await comparisonOf(records, kept, merged)).blockedBy).toBe('one_has_left');
    const { status, body } = await merge(records, { kept, merged });
    expect([status, body.code]).toEqual([409, 'merging.one_has_left']);

    await comeBack(officer, merged, TODAY);
    await join(records, { kept, merged });
    expect(await profile(kept)).toMatchObject({ isLearner: true });
    expect(await departuresOf(officer, kept)).toMatchObject([{ return: { startsOn: TODAY } }]);
  });

  test('keeps that both have left, and that one has died', async () => {
    const [kept, merged] = [await learner(), await learner()];
    goTo(TODAY);
    await depart(officer, kept, LEFT);
    await depart(officer, merged, TODAY, 'died');

    await join(records, { kept, merged });

    expect(await profile(kept)).toMatchObject({ isLearner: false, isFormerLearner: true });
    expect(await comeBack(officer, kept, TODAY)).toEqual([409, 'people.has_died']);
  });
});
