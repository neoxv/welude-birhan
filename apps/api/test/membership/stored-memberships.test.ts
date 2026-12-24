import pg from 'pg';
import { expect } from 'vitest';
import {
  CLERGY_FORM,
  fileForm,
  FIRST_SEMESTER,
  PERMANENT_FORM,
  registerMember,
} from '../support/membership.ts';
import { YONAS } from '../support/people.ts';
import { queryAsOwner } from '../support/postgres.ts';
import { test } from '../support/test.ts';
import { signInWith } from '../support/users.ts';

/** What the database itself guarantees, whatever the application does. */

test('nobody can have two Categories or two Statuses on one day', async ({ system }) => {
  const officer = await signInWith(system, { role: 'records_officer' });
  await registerMember(officer, YONAS, CLERGY_FORM);
  const add = (kind: 'category' | 'status', value: string, from: string, to: string | null) =>
    queryAsOwner(
      system.database,
      `INSERT INTO membership.${kind}_period (id, membership_id, ${kind}, starts_on, ends_on)
       SELECT gen_random_uuid(), id, '${value}', '${from}', ${to ? `'${to}'` : 'NULL'}
       FROM membership.membership`,
    );

  for (const [from, to] of [
    ['2026-12-20', '2026-12-20'],
    ['2026-01-01', '2026-12-20'],
    // The last day of Probation and the first of the Active period that is stored with it.
    ['2027-06-17', '2027-06-17'],
    ['2027-06-18', '2027-06-18'],
    ['2030-01-01', null],
  ] as const) {
    await expect(add('category', 'honorary', from, to), from).rejects.toMatchObject({
      constraint: 'category_period_overlap',
    });
    await expect(add('status', 'suspended', from, to), from).rejects.toMatchObject({
      constraint: 'status_period_overlap',
    });
  }
  // The day before joining is free.
  await add('status', 'suspended', '2026-12-19', '2026-12-19');
});

test('what a Form replaced stays on record', async ({ system }) => {
  const officer = await signInWith(system, { role: 'records_officer' });
  const { id } = await registerMember(officer, YONAS, FIRST_SEMESTER);
  system.clock.advance({ days: 10 });
  await fileForm(officer, id, PERMANENT_FORM);

  expect(
    await queryAsOwner(
      system.database,
      `SELECT category AS value, starts_on::text, ends_on::text FROM membership.category_period
       UNION ALL
       SELECT status, starts_on::text, ends_on::text FROM membership.status_period
       ORDER BY starts_on, value`,
    ),
  ).toEqual([
    { value: 'candidate', starts_on: '2026-12-20', ends_on: '2026-12-29' },
    { value: 'probation', starts_on: '2026-12-20', ends_on: '2026-12-29' },
    { value: 'active', starts_on: '2026-12-30', ends_on: null },
    { value: 'regular', starts_on: '2026-12-30', ends_on: null },
  ]);
});

test('a number belongs to one Member, with a hyphen or without', async ({ system }) => {
  const officer = await signInWith(system, { role: 'records_officer' });
  await registerMember(officer, YONAS, FIRST_SEMESTER);
  const add = (memberNumber: string) =>
    queryAsOwner(
      system.database,
      `INSERT INTO membership.membership (id, person_id, joined_on, member_number)
       VALUES (gen_random_uuid(), gen_random_uuid(), '2026-12-20', '${memberNumber}')`,
    );

  for (const memberNumber of ['Y190001', 'Y19-0001']) {
    await expect(add(memberNumber)).rejects.toMatchObject({ constraint: 'member_number_unique' });
  }
});

test('the database refuses to change a Member Number, whatever the application does', async ({
  system,
}) => {
  const officer = await signInWith(system, { role: 'records_officer' });
  await registerMember(officer, YONAS, FIRST_SEMESTER);
  const application = new pg.Client({ connectionString: system.database.applicationUrl });
  await application.connect();
  try {
    for (const change of ["member_number = 'Y190009'", 'id = gen_random_uuid()']) {
      await expect(
        application.query(`UPDATE membership.membership SET ${change}`),
        change,
      ).rejects.toMatchObject({ code: '42501' });
    }
    // An old paper may turn up later, and an HR Head corrects a wrong day. Only a merge changes whose
    // Membership it is.
    await application.query(
      "UPDATE membership.membership SET old_paper_id = '88/A', joined_on = '2020-01-01'",
    );
  } finally {
    await application.end();
  }
});

test('the application has no right to delete anything about a Membership', async ({ system }) => {
  const application = new pg.Client({ connectionString: system.database.applicationUrl });
  await application.connect();
  try {
    const { rows } = await application.query<{ name: string }>(
      `SELECT format('%I.%I', schemaname, tablename) AS name FROM pg_tables
       WHERE schemaname = 'membership'`,
    );
    expect(rows).toHaveLength(9);
    for (const { name } of rows) {
      await expect(application.query(`DELETE FROM ${name}`)).rejects.toMatchObject({
        code: '42501',
      });
      await expect(application.query(`TRUNCATE ${name}`)).rejects.toMatchObject({ code: '42501' });
    }
  } finally {
    await application.end();
  }
});
