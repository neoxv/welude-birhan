import { expect } from 'vitest';
import { auditEntries, whileChangesWait } from '../support/audit.ts';
import type { TestClient } from '../support/client.ts';
import { leave, readmission, record, signInAsHrHead, termination } from '../support/decisions.ts';
import { confirm18 } from '../support/follow-up.ts';
import { ExampleImportModule } from '../support/example-import.ts';
import {
  CHILD_FORM,
  fileForm,
  importMember,
  membershipOf,
  PERMANENT_FORM,
  registerMember,
  standingOf,
} from '../support/membership.ts';
import { bornOn, HANA, register, YONAS } from '../support/people.ts';
import { queryAsOwner } from '../support/postgres.ts';
import { startTestSystem, type TestSystem } from '../support/system.ts';
import { test } from '../support/test.ts';
import { signInWith } from '../support/users.ts';

/** The daily job that makes a Child a Candidate on the 18th Ethiopian birthday. */

/** 12 Tahsas 2001, whose 18th birthday is 12 Tahsas 2019: the day after the clock of a test starts. */
const BORN = '2008-12-21';
const BIRTHDAY = '2026-12-21';
const NEARLY_18 = bornOn(HANA, BORN);

const goTo = (system: TestSystem, day: string) => system.clock.set(`${day}T09:00:00Z`);

/** Category and Status as they were on a day. The clock is put back to the day that it was. */
async function on(system: TestSystem, browser: TestClient, id: string, day: string) {
  const now = system.clock.now().toISOString();
  goTo(system, day);
  const { category, status } = await standingOf(browser, id);
  system.clock.set(now);
  return `${category} ${status}`;
}

test('a Child becomes a Candidate on the 18th birthday and stays Active', async ({ system }) => {
  const officer = await signInWith(system, { role: 'records_officer' });
  const { id, memberNumber } = await registerMember(officer, NEARLY_18, CHILD_FORM);
  await system.runDailyJobs();
  expect((await standingOf(officer, id)).category).toBe('child');

  // 21:00 UTC is midnight in Addis Ababa, when the birthday begins.
  system.clock.set('2026-12-20T21:00:00Z');
  await system.runDailyJobs();

  expect(await standingOf(officer, id)).toEqual({
    ...{ memberNumber, category: 'candidate', status: 'active', isLearner: false },
  });
  expect((await membershipOf(officer, id)).membership).toMatchObject({
    categorySince: BIRTHDAY,
    statusSince: '2026-12-20',
    statusUntil: null,
  });
  expect(await on(system, officer, id, '2026-12-20')).toBe('child active');
});

test('the timeline says that the Category changed by itself, as no Form or decision led to it', async ({
  system,
}) => {
  const officer = await signInWith(system, { role: 'records_officer' });
  const { id } = await registerMember(officer, NEARLY_18, CHILD_FORM);
  goTo(system, BIRTHDAY);
  await system.runDailyJobs();

  const { items } = (await officer.get(`/api/people/${id}/timeline`)).body;
  const categories = items.filter(({ kind }: { kind: string }) => kind === 'category');
  expect(categories).toMatchObject([
    { value: 'candidate', startsOn: BIRTHDAY, endsOn: null, isAutomatic: true, form: null },
    { value: 'child', endsOn: '2026-12-20', isAutomatic: false, form: 'child' },
  ]);
});

test('the change is logged as done by the system, without what is personal', async ({ system }) => {
  const officer = await signInWith(system, { role: 'records_officer' });
  const { id } = await registerMember(officer, NEARLY_18, CHILD_FORM);
  goTo(system, BIRTHDAY);
  await system.runDailyJobs();

  const entries = await auditEntries(system, 'membership.category_changed');

  expect(entries).toMatchObject([
    {
      actor_id: null,
      actor_username: null,
      record_type: 'membership.membership',
      person_id: id,
      changes: { category: { sensitive: true }, categorySince: { sensitive: true } },
      details: {},
    },
  ]);
  expect(JSON.stringify(entries)).not.toMatch(/child|candidate|2026-12-21"|Hana/);
});

test('running the job again changes nothing', async ({ system }) => {
  const officer = await signInWith(system, { role: 'records_officer' });
  const { id } = await registerMember(officer, NEARLY_18, CHILD_FORM);
  goTo(system, BIRTHDAY);
  await system.runDailyJobs();
  const before = [await membershipOf(officer, id), (await auditEntries(system)).length];

  await system.runDailyJobs();
  system.clock.advance({ days: 1 });
  await system.runDailyJobs();

  expect([await membershipOf(officer, id), (await auditEntries(system)).length]).toEqual(before);
});

test('two copies of the API that do it at the same moment change it once', async ({ system }) => {
  const officer = await signInWith(system, { role: 'records_officer' });
  const { id } = await registerMember(officer, NEARLY_18, CHILD_FORM);
  const other = await system.startCopy();
  goTo(system, BIRTHDAY);

  // Both have found the Child before either has changed anything.
  await whileChangesWait(system, 2, () => [system.runDailyJobs(), other.runDailyJobs()]);
  await other.stop();

  expect((await membershipOf(officer, id)).membership).toMatchObject({
    ...{ category: 'candidate', categorySince: BIRTHDAY, status: 'active' },
  });
  expect(await auditEntries(system, 'membership.category_changed')).toHaveLength(1);
});

test('after days when the server was off, the change still dates from the birthday', async ({
  system,
}) => {
  const officer = await signInWith(system, { role: 'records_officer' });
  const first = await registerMember(officer, NEARLY_18, CHILD_FORM);
  const second = await registerMember(officer, bornOn(HANA, '2008-12-24'), CHILD_FORM);
  const later = await registerMember(officer, bornOn(HANA, '2009-01-20'), CHILD_FORM);
  goTo(system, '2027-01-10');

  await system.runDailyJobs();

  expect((await membershipOf(officer, first.id)).membership.categorySince).toBe(BIRTHDAY);
  expect((await membershipOf(officer, second.id)).membership.categorySince).toBe('2026-12-24');
  expect((await standingOf(officer, later.id)).category).toBe('child');
  expect(await on(system, officer, second.id, '2026-12-23')).toBe('child active');
  expect(await on(system, officer, second.id, '2026-12-24')).toBe('candidate active');
});

test('whoever was born on 6 Pagume turns 18 on New Year’s Day', async ({ system }) => {
  const officer = await signInWith(system, { role: 'records_officer' });
  // 6 Pagume 2003. The year 2021 has only five days of Pagume.
  const { id } = await registerMember(officer, bornOn(HANA, '2011-09-11'), CHILD_FORM);
  goTo(system, '2029-09-10');
  await system.runDailyJobs();
  expect((await standingOf(officer, id)).category).toBe('child');

  goTo(system, '2029-09-11');
  await system.runDailyJobs();

  expect((await membershipOf(officer, id)).membership.categorySince).toBe('2029-09-11');
});

test('a leave goes on, but nobody else is touched', async ({ system }) => {
  const officer = await signInWith(system, { role: 'records_officer' });
  const child = async (birth = NEARLY_18) => (await registerMember(officer, birth, CHILD_FORM)).id;
  const onLeave = await child();
  const head = await signInAsHrHead(system);
  await record(head, onLeave, leave('2026-12-20'));
  const terminated = await child();
  await record(head, terminated, await termination(head, '2026-12-20'));
  const approximate = await child(bornOn(HANA, '2009-03-10', 'year'));
  const regular = await child();
  const learner = await register(officer, NEARLY_18);
  goTo(system, BIRTHDAY);
  await fileForm(officer, regular, PERMANENT_FORM);
  // Long after the last birthday that the approximate date leaves open.
  goTo(system, '2028-01-01');

  await system.runDailyJobs();

  expect(await on(system, officer, onLeave, BIRTHDAY)).toBe('candidate on_leave');
  expect((await standingOf(officer, terminated)).category).toBe('child');
  expect((await standingOf(officer, approximate)).category).toBe('child');
  expect((await standingOf(officer, regular)).category).toBe('regular');
  expect((await standingOf(officer, learner)).category).toBeNull();
  expect(await auditEntries(system, 'membership.category_changed')).toHaveLength(1);
});

test('what is planned for a later day stays planned', async ({ system }) => {
  const officer = await signInWith(system, { role: 'records_officer' });
  const head = await signInAsHrHead(system);
  const { id } = await registerMember(officer, NEARLY_18, CHILD_FORM);
  await record(head, id, leave('2027-01-10'));
  goTo(system, BIRTHDAY);

  await system.runDailyJobs();

  expect(await on(system, officer, id, '2027-01-09')).toBe('candidate active');
  expect(await on(system, officer, id, '2027-01-10')).toBe('candidate on_leave');
});

test('someone who had left the school by then is a Candidate from the day of coming back', async ({
  system,
}) => {
  const officer = await signInWith(system, { role: 'records_officer' });
  const { id } = await registerMember(officer, NEARLY_18, CHILD_FORM);
  const head = await signInAsHrHead(system);
  await record(head, id, await termination(head, '2026-12-20'));
  goTo(system, '2027-03-01');
  await system.runDailyJobs();
  await record(head, id, readmission('2027-03-01'));

  await system.runDailyJobs();

  expect((await membershipOf(officer, id)).membership).toMatchObject({
    ...{ category: 'candidate', categorySince: '2027-03-01' },
    ...{ status: 'probation', statusSince: '2027-03-01' },
  });
  expect(await on(system, officer, id, '2027-02-28')).toBe('child terminated');
});

test('a Child from an old paper, who turned 18 long ago, is a Candidate since then', async () => {
  const system = await startTestSystem({ modules: [ExampleImportModule] });
  const officer = await signInWith(system, { role: 'records_officer' });
  const id = await register(officer, bornOn(YONAS, '2002-01-20'));
  await importMember(officer, id, '2012-09-11', CHILD_FORM);

  await system.runDailyJobs();

  // 12 Tirr 1994 and 12 Tirr 2012.
  expect((await membershipOf(officer, id)).membership).toMatchObject({
    ...{ joinedOn: '2012-09-11', category: 'candidate', categorySince: '2020-01-21' },
    ...{ status: 'active', statusSince: '2012-09-11' },
  });
  await system.stop();
});

test('a Permanent Form from between the birthday and the change by age counts from its own day', async () => {
  const system = await startTestSystem({ modules: [ExampleImportModule] });
  const officer = await signInWith(system, { role: 'records_officer' });
  const { id: exact } = await registerMember(officer, NEARLY_18, CHILD_FORM);
  // Certainly 18 one day later, but with a change that dates from when an officer made it.
  const { id: approximate } = await registerMember(
    officer,
    bornOn(HANA, '2008-06-22', 'age'),
    CHILD_FORM,
  );
  goTo(system, '2026-12-28');
  await system.runDailyJobs();
  expect((await confirm18(officer, approximate)).status).toBe(204);
  await importMember(officer, approximate, '2026-12-23', PERMANENT_FORM);
  // The same day as the change, which had nothing in its way before either.
  await importMember(officer, exact, BIRTHDAY, PERMANENT_FORM);

  for (const [id, since] of [
    [approximate, '2026-12-23'],
    [exact, BIRTHDAY],
  ] as const) {
    expect((await membershipOf(officer, id)).membership).toMatchObject({
      ...{ category: 'regular', categorySince: since, status: 'active' },
    });
  }
  expect(await on(system, officer, approximate, '2026-12-22')).toBe('child active');
  await system.stop();
});

test('the jobs run when the API starts and again on every day after it', async ({ system }) => {
  const officer = await signInWith(system, { role: 'records_officer' });
  const today = await registerMember(officer, NEARLY_18, CHILD_FORM);
  const tomorrow = await registerMember(officer, bornOn(HANA, '2008-12-22'), CHILD_FORM);
  goTo(system, BIRTHDAY);
  const isCandidate = async ({ id }: { id: string }) =>
    (await standingOf(officer, id)).category === 'candidate';

  system.startDailyJobs(10);

  await expect.poll(() => isCandidate(today)).toBe(true);
  expect(await isCandidate(tomorrow)).toBe(false);
  system.clock.set('2026-12-21T21:00:00Z');
  await expect.poll(() => isCandidate(tomorrow)).toBe(true);
});

test('a job that fails is tried again, and one person does not hold up another', async ({
  system,
}) => {
  const officer = await signInWith(system, { role: 'records_officer' });
  const blocked = await registerMember(officer, NEARLY_18, CHILD_FORM);
  const other = await registerMember(officer, NEARLY_18, CHILD_FORM);
  await queryAsOwner(
    system.database,
    `CREATE FUNCTION refuse() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
       RAISE EXCEPTION 'refused'; END $$;
     CREATE TRIGGER refuse BEFORE INSERT ON audit.entry FOR EACH ROW
       WHEN (new.person_id = '${blocked.id}') EXECUTE FUNCTION refuse()`,
  );
  goTo(system, BIRTHDAY);

  await expect(system.runDailyJobs()).rejects.toThrow('Daily jobs failed: coming of age');
  expect((await standingOf(officer, blocked.id)).category).toBe('child');
  expect((await standingOf(officer, other.id)).category).toBe('candidate');

  system.startDailyJobs(10);
  await queryAsOwner(system.database, 'DROP TRIGGER refuse ON audit.entry');
  await expect.poll(async () => (await standingOf(officer, blocked.id)).category).toBe('candidate');
});
