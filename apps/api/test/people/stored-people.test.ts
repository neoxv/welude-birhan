import pg from 'pg';
import { expect } from 'vitest';
import { HANA, moveToSection, register } from '../support/people.ts';
import { queryAsOwner } from '../support/postgres.ts';
import { JUNIORS } from '../support/settings.ts';
import { test } from '../support/test.ts';
import { CHILDREN, signInWith } from '../support/users.ts';

/** What the database itself guarantees, whatever the application does. */

test('nobody can belong to two Sections on one day', async ({ system }) => {
  const officer = await signInWith(system, { role: 'records_officer' });
  const hana = await register(officer, HANA);
  await moveToSection(system, hana, JUNIORS, '2027-01-10');
  const add = (from: string, to: string | null) =>
    queryAsOwner(
      system.database,
      `INSERT INTO people.section_period (id, person_id, section_id, starts_on, ends_on)
       VALUES (gen_random_uuid(), '${hana}', '${CHILDREN}', '${from}', ${to ? `'${to}'` : 'NULL'})`,
    );

  for (const [from, to] of [
    ['2027-01-09', '2027-01-09'],
    ['2027-01-10', '2027-01-10'],
    ['2026-12-01', '2026-12-20'],
    ['2028-01-01', null],
  ] as const) {
    await expect(add(from, to), `${from} to ${to}`).rejects.toMatchObject({
      constraint: 'section_period_overlap',
    });
  }
  await expect(add('2026-12-10', '2026-12-08')).rejects.toMatchObject({ code: '23514' });
  // The days before the first period are free, and a period that covers no day is in nobody's way.
  await add('2026-12-01', '2026-12-19');
  await add('2027-01-10', '2027-01-09');
});

test('a Section that is replaced on the day it began stays on record', async ({ system }) => {
  const officer = await signInWith(system, { role: 'records_officer' });
  const hana = await register(officer, HANA);

  await moveToSection(system, hana, JUNIORS, '2026-12-20');

  expect((await officer.get(`/api/people/${hana}`)).body.sectionId).toBe(JUNIORS);
  const periods = await queryAsOwner(
    system.database,
    `SELECT section_id FROM people.section_period WHERE person_id = '${hana}'
     ORDER BY ends_on NULLS LAST`,
  );
  expect(periods).toEqual([{ section_id: CHILDREN }, { section_id: JUNIORS }]);
});

test('the application has no right to delete anything about a person', async ({ system }) => {
  const officer = await signInWith(system, { role: 'records_officer' });
  await register(officer, HANA);
  const application = new pg.Client({ connectionString: system.database.applicationUrl });
  await application.connect();
  try {
    const tables = (
      await application.query<{ name: string }>(
        `SELECT format('%I.%I', schemaname, tablename) AS name FROM pg_tables
         WHERE schemaname = 'people'`,
      )
    ).rows.map(({ name }) => name);
    expect(tables).toEqual(
      expect.arrayContaining(['people.person_record', 'people.section_period']),
    );
    for (const table of tables) {
      await expect(application.query(`DELETE FROM ${table}`)).rejects.toMatchObject({
        code: '42501',
      });
      await expect(application.query(`TRUNCATE ${table}`)).rejects.toMatchObject({ code: '42501' });
    }
  } finally {
    await application.end();
  }
});
