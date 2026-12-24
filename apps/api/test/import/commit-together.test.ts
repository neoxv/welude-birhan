import pg from 'pg';
import { expect } from 'vitest';
import { auditEntries, untilWaiting, whileChangesWait } from '../support/audit.ts';
import { file, fileForm, FIRST_SEMESTER } from '../support/membership.ts';
import { answered, bornOn, register, YONAS } from '../support/people.ts';
import { queryAsOwner } from '../support/postgres.ts';
import {
  check,
  commit,
  decide,
  HANA_ROW,
  peopleFile,
  REGULAR_ROW,
  rowsOf,
  tryToCommit,
  YONAS_ROW,
} from '../support/spreadsheets.ts';
import type { TestSystem } from '../support/system.ts';
import { test } from '../support/test.ts';
import { signInWith } from '../support/users.ts';

/** What happens at the same moment as a commit, or when it is cut off. */

const signIn = (system: TestSystem) => signInWith(system, { role: 'records_officer' });
const member = (givenName: string, yearJoined: string, phone: string) => ({
  ...{ ...REGULAR_ROW, givenName, yearJoined, phone },
});

test('two officers who commit the same rows add everyone once', async ({ system }) => {
  const [one, other] = [await signIn(system), await signIn(system)];
  const { id } = await check(one, peopleFile(YONAS_ROW, HANA_ROW, REGULAR_ROW));

  // The second waits for its turn without a connection to the database.
  const answers = await whileChangesWait(system, 1, () => [
    commit(one, id, [2, 3, 4]),
    commit(other, id, [2, 3, 4]),
  ]);

  expect(answers.map(({ commit: saved, before }) => [saved?.rows ?? 0, before]).sort()).toEqual([
    [0, 3],
    [3, 0],
  ]);
  expect((await auditEntries(system, 'import.person_added')).length).toBe(3);
  const [{ people }] = (await queryAsOwner(
    system.database,
    'SELECT count(*)::int AS people FROM people.person WHERE learner_from IS NOT NULL',
  )) as [{ people: number }];
  expect(people).toBe(3);
});

test('two files with the same years in another order both enter', async ({ system }) => {
  const [one, other] = [await signIn(system), await signIn(system)];
  const first = await check(
    one,
    peopleFile(member('Meron', '2010', '0944000001'), member('Rahel', '2018', '0944000002')),
  );
  const second = await check(
    other,
    peopleFile(member('Liya', '2018', '0944000003'), member('Selam', '2010', '0944000004')),
  );

  const answers = await whileChangesWait(system, 1, () => [
    commit(one, first.id),
    commit(other, second.id),
  ]);

  expect(answers.map(({ commit: saved }) => saved.registered)).toEqual([2, 2]);
  const numbers = [];
  for (const batchId of [first.id, second.id]) {
    for (const { committed } of await rowsOf(one, batchId)) {
      numbers.push((await one.get(`/api/people/${committed.personId}`)).body.memberNumber);
    }
  }
  expect(numbers.sort()).toEqual(['Y100001', 'Y100002', 'Y180001', 'Y180002']);
});

test('a registration and Forms of the same years go through beside it', async ({ system }) => {
  const [one, other] = [await signIn(system), await signIn(system)];
  const learners = [
    await register(other, { ...bornOn(YONAS, '1996-10-20'), givenName: 'Abel' }),
    await register(other, { ...bornOn(YONAS, '1996-10-20'), givenName: 'Kidus' }),
  ];
  const { id } = await check(
    one,
    peopleFile(member('Meron', '2019', '0944000001'), member('Rahel', '2018', '0944000002')),
  );
  const newcomer = await answered(other, { ...YONAS, givenName: 'Samuel' });

  const statuses = await whileChangesWait(system, 2, () => [
    tryToCommit(one, id, [2, 3]).then(({ status }) => status),
    file(other, learners[0]!, FIRST_SEMESTER).then(({ status }) => status),
    other.post('/api/people', newcomer).then(({ status }) => status),
  ]);

  expect(statuses).toEqual([201, 201, 201]);
  const next = await fileForm(other, learners[1]!, FIRST_SEMESTER);
  expect(next).toBe('Y190003');
});

test('an answer that comes during the commit is too late', async ({ system }) => {
  const officer = await signIn(system);
  const { id } = await check(officer, peopleFile(YONAS_ROW));

  const owner = new pg.Client({ connectionString: system.database.ownerUrl });
  await owner.connect();
  let isAnswered = false;
  try {
    await owner.query('BEGIN; LOCK TABLE audit.entry IN SHARE MODE');
    const committing = tryToCommit(officer, id, [2]);
    await untilWaiting(owner, 1);
    const deciding = decide(officer, id, 2, 'leave out').finally(() => (isAnswered = true));
    await new Promise((resolve) => setTimeout(resolve, 300));
    expect(isAnswered).toBe(false);
    await owner.query('COMMIT');
    expect((await committing).status).toBe(201);
    const { status, body } = await deciding;
    expect([status, body.code]).toEqual([409, 'import.already_committed']);
  } finally {
    await owner.end();
  }
});

test('a server that stops halfway leaves nothing, and the rows can be committed again', async ({
  system,
}) => {
  const officer = await signIn(system);
  const rows = [YONAS_ROW, HANA_ROW, REGULAR_ROW];
  const { id } = await check(officer, peopleFile(...rows));
  const count = async () => {
    const [counted] = await queryAsOwner(
      system.database,
      `SELECT (SELECT count(*) FROM people.person)::int AS people,
         (SELECT count(*) FROM people.family_tie)::int AS ties,
         (SELECT count(*) FROM membership.membership)::int AS members,
         (SELECT count(*) FROM cards.code)::int AS codes,
         (SELECT count(*) FROM import.commit)::int AS commits`,
    );
    return counted;
  };
  const before = await count();

  const owner = new pg.Client({ connectionString: system.database.ownerUrl });
  await owner.connect();
  try {
    // Everything but the log is written by then. It ends as it would if the server lost its power.
    await owner.query('BEGIN; LOCK TABLE audit.entry IN SHARE MODE');
    const committing = tryToCommit(officer, id, [2, 3, 4]);
    await untilWaiting(owner, 1);
    await owner.query(
      `SELECT pg_terminate_backend(pid) FROM pg_stat_activity
       WHERE datname = current_database() AND wait_event_type = 'Lock'`,
    );
    await owner.query('COMMIT');
    expect((await committing).status).toBe(500);
  } finally {
    await owner.end();
  }

  expect(await count()).toEqual(before);
  expect((await officer.get(`/api/import/batches/${id}`)).body).toMatchObject({
    ...{ readyRows: [2, 3, 4], commits: [] },
  });
  expect((await commit(officer, id)).commit).toMatchObject({ registered: 3, guardians: 1 });
});

test('the log has one entry for each person, without anything about them', async ({ system }) => {
  const officer = await signIn(system);
  const suspended = {
    ...{ ...REGULAR_ROW, status: 'Suspended', statusSince: '01/02/2019' },
    ...{ statusUntil: '01/08/2019', statusReason: 'Disturbed the choir', statusDecision: 'MC/4' },
    ...{ oldPaperId: 'M/77/2010' },
  };
  const { id } = await check(officer, peopleFile(YONAS_ROW, HANA_ROW, suspended));
  const earlier = (await auditEntries(system)).length;

  await commit(officer, id, [2, 3, 4]);

  const entries = (await auditEntries(system)).slice(earlier);
  const about = entries.map(({ action, details }) => [action, details.row ?? null]);
  expect(about.toSorted()).toEqual([
    ['import.guardian_added', 3],
    ['import.person_added', 2],
    ['import.person_added', 3],
    ['import.person_added', 4],
    ['import.rows_committed', null],
  ]);
  const [meron] = entries.filter(({ details }) => details.row === 4);
  expect(meron).toMatchObject({
    record_type: 'people.person',
    changes: { memberNumber: { old: null, new: 'Y100001' }, status: { sensitive: true } },
    details: { import: id, row: 4 },
  });
  expect(entries.at(-1)).toMatchObject({
    details: { rows: 3, registered: 3, onRecord: 0, guardians: 1 },
  });
  const log = JSON.stringify(entries);
  for (const value of [
    ...['Yonas', 'Hana', 'Sara', 'Meron', '911234567', '933000001', 'suspended', 'regular'],
    ...['MC/4', 'choir', 'M/77', '2007-09-12', 'people.xlsx'],
  ]) {
    expect(log).not.toContain(value);
  }
});
