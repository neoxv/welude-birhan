import { afterEach, beforeEach, expect, test } from 'vitest';
import { auditEntries, whileChangesWait } from '../support/audit.ts';
import type { TestClient } from '../support/client.ts';
import { ExampleImportModule } from '../support/example-import.ts';
import { confirm18, followUp, listed } from '../support/follow-up.ts';
import { record, signInAsHrHead, termination } from '../support/decisions.ts';
import { correctBirth } from '../support/editing.ts';
import {
  CHILD_FORM,
  fileForm,
  FIRST_SEMESTER,
  importMember,
  membershipOf,
  PERMANENT_FORM,
  registerMember,
  setStatus,
  standingOf,
  TRANSFER,
} from '../support/membership.ts';
import { join } from '../support/merging.ts';
import { bornOn, HANA, register, YONAS } from '../support/people.ts';
import { startTestSystem, type TestSystem } from '../support/system.ts';
import { CHILDREN, signInWith } from '../support/users.ts';

/** Members who turned 18 and owe a Permanent Form, and those of whom only an officer can say so. */

const NEARLY_18 = bornOn(HANA, '2008-12-21');
/** Born some time in 2001 E.C., so 18 between 11 September 2026 and 10 September 2027. */
const YEAR_ONLY = bornOn(HANA, '2009-03-10', 'year');

let system: TestSystem;
let officer: TestClient;
beforeEach(async () => {
  system = await startTestSystem({ modules: [ExampleImportModule] });
  officer = await signInWith(system, { role: 'records_officer' });
});
afterEach(() => system.stop());

const goTo = (day: string) => system.clock.set(`${day}T09:00:00Z`);
const member = async (person: object, form: object) =>
  (await registerMember(officer, person, form)).id;

test('a Child who turned 18 is listed until the Permanent Form is filed', async () => {
  const id = await member(NEARLY_18, CHILD_FORM);
  await system.runDailyJobs();
  expect(await listed(officer, 'turned-18')).toEqual([]);

  goTo('2026-12-21');
  const expected = {
    ...{ total: 1, pageSize: 50 },
    items: [{ id, givenName: 'Hana', turned18On: '2026-12-21', isApproximate: false }],
  };
  // It does not depend on the job, which may be late.
  expect(await followUp(officer, 'turned-18')).toMatchObject(expected);
  await system.runDailyJobs();
  expect(await followUp(officer, 'turned-18')).toMatchObject(expected);
  goTo('2029-01-01');
  expect(await listed(officer, 'turned-18')).toEqual([id]);

  await fileForm(officer, id, PERMANENT_FORM);
  expect(await followUp(officer, 'turned-18')).toEqual({ items: [], total: 0, pageSize: 50 });
});

test('whoever has waited longest comes first', async () => {
  const [second, first] = [
    await member(bornOn(HANA, '2009-02-01'), CHILD_FORM),
    await member(NEARLY_18, CHILD_FORM),
  ];
  goTo('2027-06-01');

  expect(await listed(officer, 'turned-18')).toEqual([first, second]);
});

test('a Candidate is listed if they became a Member before turning 18, not after', async () => {
  const young = await member(NEARLY_18, FIRST_SEMESTER);
  await member(YONAS, FIRST_SEMESTER);
  await member(YONAS, TRANSFER);
  await register(officer, YONAS);
  goTo('2026-12-21');

  expect(await listed(officer, 'turned-18')).toEqual([young]);
});

test('Members from old papers are listed as well', async () => {
  // 18 on 21 January 2020.
  const adult = bornOn(YONAS, '2002-01-20');
  const child = await register(officer, adult);
  const candidate = await register(officer, adult);
  const joinedLater = await register(officer, adult);
  const regular = await register(officer, adult);
  await importMember(officer, child, '2012-09-11', CHILD_FORM);
  await importMember(officer, candidate, '2019-09-12', FIRST_SEMESTER);
  await importMember(officer, joinedLater, '2024-09-11', FIRST_SEMESTER);
  await importMember(officer, regular, '2024-09-11', PERMANENT_FORM);

  // The paper of a Candidate who joined as an adult says Active, but there is no Permanent Form.
  expect((await listed(officer, 'turned-18')).sort()).toEqual([child, candidate].sort());
  await setStatus(system, joinedLater, 'active', '2026-12-20');
  expect((await listed(officer, 'turned-18')).sort()).toEqual(
    [child, candidate, joinedLater].sort(),
  );
});

test('someone who left the school is on neither list', async () => {
  const exact = await member(NEARLY_18, CHILD_FORM);
  const approximate = await member(YEAR_ONLY, CHILD_FORM);
  goTo('2026-12-21');
  expect(await listed(officer, 'turned-18')).toEqual([exact]);
  expect(await listed(officer, 'birth-dates')).toEqual([approximate]);

  const head = await signInAsHrHead(system);
  for (const id of [exact, approximate]) {
    await record(head, id, await termination(head, '2026-12-21'));
  }

  expect(await listed(officer, 'turned-18')).toEqual([]);
  expect(await listed(officer, 'birth-dates')).toEqual([]);
});

test('a Child with an approximate birth date is listed for review from the first day they may be 18', async () => {
  goTo('2026-12-20');
  // Only the month is known: some time in Tirr 2001, so 18 between 9 January and 7 February 2027.
  const id = await member(bornOn(HANA, '2009-01-23', 'month'), CHILD_FORM);
  goTo('2027-01-08');
  expect(await listed(officer, 'birth-dates')).toEqual([]);

  goTo('2027-01-09');
  expect((await followUp(officer, 'birth-dates')).items).toMatchObject([
    { id, category: 'child', isCertainly18: false },
  ]);
  goTo('2027-02-07');
  expect((await followUp(officer, 'birth-dates')).items).toMatchObject([
    { id, isCertainly18: true },
  ]);

  // However long it takes, nothing changes by itself.
  goTo('2030-01-01');
  await system.runDailyJobs();
  expect((await standingOf(officer, id)).category).toBe('child');
  expect(await listed(officer, 'birth-dates')).toEqual([id]);
  expect(await listed(officer, 'turned-18')).toEqual([]);
});

test('the review names nobody’s birth date, and whoever is certainly 18 comes first', async () => {
  const later = await member(YEAR_ONLY, CHILD_FORM);
  const certain = await member(bornOn(HANA, '2008-12-24', 'month'), CHILD_FORM);
  goTo('2027-01-10');
  const views = async () => (await auditEntries(system, 'people.child_details_viewed')).length;
  const before = await views();

  const { items } = await followUp(officer, 'birth-dates');

  expect(items.map(({ id }: { id: string }) => id)).toEqual([certain, later]);
  expect(JSON.stringify(items)).not.toMatch(/birth|2009|2008|2001/);
  // Not a view of a child's personal details.
  expect(await views()).toBe(before);
});

test('once the exact birth date is found out, the daily job does the rest', async () => {
  const id = await member(YEAR_ONLY, CHILD_FORM);
  goTo('2027-03-01');
  expect(await listed(officer, 'birth-dates')).toEqual([id]);

  await correctBirth(officer, id, '2009-02-10');
  expect(await listed(officer, 'birth-dates')).toEqual([]);
  expect(await listed(officer, 'turned-18')).toEqual([id]);
  await system.runDailyJobs();

  // Born on 3 Yekatit 2001, so 18 on 3 Yekatit 2019.
  expect((await membershipOf(officer, id)).membership).toMatchObject({
    ...{ category: 'candidate', categorySince: '2027-02-10', status: 'active' },
  });
  expect(await listed(officer, 'turned-18')).toEqual([id]);
});

test('an officer makes a Child a Candidate once they are certainly 18', async () => {
  const id = await member(YEAR_ONLY, CHILD_FORM);
  goTo('2027-09-09');
  const early = await confirm18(officer, id);
  expect([early.status, early.body.code]).toEqual([409, 'membership.perhaps_not_18']);
  expect((await standingOf(officer, id)).category).toBe('child');

  // A few days after the last one that it can have been, 5 Pagume 2019.
  goTo('2027-09-12');
  expect((await confirm18(officer, id)).status).toBe(204);

  expect((await membershipOf(officer, id)).membership).toMatchObject({
    ...{ category: 'candidate', categorySince: '2027-09-12' },
    ...{ status: 'active', statusSince: '2026-12-20' },
  });
  expect(await listed(officer, 'birth-dates')).toEqual([]);
  expect((await followUp(officer, 'turned-18')).items).toMatchObject([
    { id, turned18On: '2027-09-10', isApproximate: true },
  ]);
  const { body: session } = await officer.get('/api/session');
  expect(await auditEntries(system, 'membership.category_changed')).toMatchObject([
    { actor_id: session.user.id, person_id: id, changes: { category: { sensitive: true } } },
  ]);
});

test('an old page does not change the birthday that has been found out meanwhile', async () => {
  const [adult, minor] = [await member(YEAR_ONLY, CHILD_FORM), await member(YEAR_ONLY, CHILD_FORM)];
  goTo('2027-09-20');
  expect((await listed(officer, 'birth-dates')).sort()).toEqual([adult, minor].sort());
  // Both pages still offer to make them a Candidate. 18 on 10 February 2027 and 1 January 2028.
  await correctBirth(officer, adult, '2009-02-10');
  await correctBirth(officer, minor, '2010-01-01');

  expect((await confirm18(officer, adult)).status).toBe(204);
  const refused = await confirm18(officer, minor);

  expect([refused.status, refused.body.code]).toEqual([409, 'membership.perhaps_not_18']);
  expect((await membershipOf(officer, adult)).membership).toMatchObject({
    ...{ category: 'candidate', categorySince: '2027-02-10' },
  });
  await system.runDailyJobs();
  expect(await auditEntries(system, 'membership.category_changed')).toHaveLength(1);
});

test('it is refused for whoever is no Child', async () => {
  const learner = await register(officer, YONAS);
  const candidate = await member(YONAS, FIRST_SEMESTER);
  const terminated = await member(YEAR_ONLY, CHILD_FORM);
  const head = await signInAsHrHead(system);
  await record(head, terminated, await termination(head, '2026-12-20'));
  goTo('2028-01-01');

  const answers = [];
  for (const id of [learner, candidate, terminated]) {
    const { status, body } = await confirm18(officer, id);
    answers.push([status, body.code]);
  }

  expect(answers).toEqual([
    [409, 'membership.not_a_child'],
    [409, 'membership.not_a_child'],
    [409, 'membership.terminated'],
  ]);
});

test('of two officers who do it at once, the second is told', async () => {
  const id = await member(YEAR_ONLY, CHILD_FORM);
  goTo('2027-09-12');

  const answers = await whileChangesWait(system, 2, () => [
    confirm18(officer, id),
    confirm18(officer, id),
  ]);

  expect(answers.map(({ status }) => status).sort()).toEqual([204, 409]);
  expect(await auditEntries(system, 'membership.category_changed')).toHaveLength(1);
});

test('only whoever files Forms for the person may do it', async () => {
  const id = await member(YEAR_ONLY, CHILD_FORM);
  const { sectionId } = (await officer.get(`/api/people/${id}`)).body;
  goTo('2027-09-12');
  for (const role of [
    'system_administrator',
    'hr_head',
    'auditor',
    'attendance_operator',
  ] as const) {
    expect((await confirm18(await signInWith(system, { role }), id)).status, role).toBe(403);
  }
  for (const grant of [
    { role: 'section_head', sectionId },
    { role: 'records_officer', sectionId: CHILDREN },
  ] as const) {
    expect((await confirm18(await signInWith(system, grant), id)).status, grant.role).toBe(403);
  }

  const own = await signInWith(system, { role: 'hr_officer', sectionId });
  expect((await confirm18(own, id)).status).toBe(204);
});

test('someone whose two records were joined is listed once, by the earlier Membership', async () => {
  const merged = await member(NEARLY_18, CHILD_FORM);
  goTo('2026-12-21');
  await system.runDailyJobs();
  // The other record began as that of an adult, who owes nothing until Probation ends.
  const kept = await member(NEARLY_18, FIRST_SEMESTER);
  expect(await listed(officer, 'turned-18')).toEqual([merged]);
  await setStatus(system, kept, 'active', '2026-12-21');

  await join(officer, { kept, merged });

  expect(await listed(officer, 'turned-18')).toEqual([kept]);
});
