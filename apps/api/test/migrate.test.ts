import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test as base, expect } from 'vitest';
import { migrate } from '../src/platform/database/migrate.ts';
import { createDatabase, queryAsOwner, type TestDatabase } from './support/postgres.ts';

interface Branch {
  database: TestDatabase;
  add: (name: string, sql: string) => Promise<void>;
  migrate: () => Promise<void>;
}

/** A database, and a folder of migrations that grows the way merged branches make it grow. */
const test = base.extend<{ branch: Branch }>({
  // eslint-disable-next-line no-empty-pattern
  branch: async ({}, use) => {
    const directory = await mkdtemp(join(tmpdir(), 'migrations-'));
    const database = await createDatabase();
    await use({
      database,
      add: async (name, sql) => {
        await mkdir(dirname(join(directory, name)), { recursive: true });
        await writeFile(join(directory, name), sql);
      },
      migrate: () => migrate({ ...database, directory }),
    });
    await database.drop();
    await rm(directory, { recursive: true });
  },
});

test('a migration merged late still runs, although a newer one ran before it', async ({
  branch,
}) => {
  await branch.add('cards/202702010900_card.sql', 'CREATE TABLE newer (id int)');
  await branch.migrate();

  await branch.add('people/202701010900_person.sql', 'CREATE TABLE late (id int)');
  await branch.migrate();

  expect(await queryAsOwner(branch.database, 'SELECT * FROM late, newer')).toEqual([]);
});

test('migrating again changes nothing, and two at once do not collide', async ({ branch }) => {
  await branch.add('cards/202702010900_card.sql', 'CREATE TABLE card (id int)');

  await Promise.all([branch.migrate(), branch.migrate()]);
  await branch.migrate();

  expect(await queryAsOwner(branch.database, 'SELECT * FROM card')).toEqual([]);
});

test('changing a migration that has run is refused', async ({ branch }) => {
  await branch.add('cards/202702010900_card.sql', 'CREATE TABLE card (id int)');
  await branch.migrate();
  await branch.add('cards/202702010900_card.sql', 'CREATE TABLE card (id bigint)');

  await expect(branch.migrate()).rejects.toThrow('was changed after it ran');
});

test('a migration that fails halfway leaves nothing behind', async ({ branch }) => {
  await branch.add('cards/202702010900_card.sql', 'CREATE TABLE half (id int); SELECT 1/0;');

  await expect(branch.migrate()).rejects.toThrow('cards/202702010900_card.sql failed');

  const tables = await queryAsOwner(
    branch.database,
    `SELECT FROM pg_tables WHERE tablename = 'half'`,
  );
  expect(tables).toEqual([]);
});

test('the application account cannot create tables or delete what is recorded', async () => {
  const database = await createDatabase();
  const asApplication = { ...database, ownerUrl: database.applicationUrl };

  await expect(queryAsOwner(asApplication, 'CREATE TABLE mine (id int)')).rejects.toThrow(
    'permission denied',
  );
  await expect(queryAsOwner(asApplication, 'DELETE FROM identity.role_grant')).rejects.toThrow(
    'permission denied',
  );
  await database.drop();
});
