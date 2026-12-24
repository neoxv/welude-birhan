import { Controller, Get, Inject, Logger, Module } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { expect, test as base, vi } from 'vitest';
import { Public } from '../src/platform/access.ts';
import { ReturnsNothing } from '../src/platform/contract.ts';
import { Database } from '../src/platform/database/database.ts';
import { YONAS } from './support/people.ts';
import { queryAsOwner } from './support/postgres.ts';
import { runCommand } from './support/run-command.ts';
import { HANA_ROW, peopleFile, YONAS_ROW } from './support/spreadsheets.ts';
import { ADMINISTRATOR, startTestSystem, type TestSystem } from './support/system.ts';
import { signInWith } from './support/users.ts';

const NAME = 'Hana Example\n    at home (Addis:1:1)';

/** Queries that the database refuses, each repeating a value in another part of its answer. */
@Public()
@Controller('failing')
class FailingController {
  constructor(@Inject(Database) private readonly database: Database) {}

  @Get('cast')
  @ReturnsNothing()
  async cast() {
    await this.database.connection.execute(sql`SELECT ${NAME}::uuid`);
  }

  @Get('duplicate')
  @ReturnsNothing()
  async duplicate() {
    await this.database.connection.execute(
      sql`INSERT INTO identity.account (id, username, password_hash, created_at)
          SELECT ${crypto.randomUUID()}, username, ${NAME}, created_at FROM identity.account`,
    );
  }

  @Get('wrapped')
  @ReturnsNothing()
  async wrapped() {
    try {
      await this.cast();
    } catch (cause) {
      new Logger('Failing').warn('Trying something else', cause);
      throw new Error('A module added its own explanation', { cause });
    }
  }

  @Get('own-mistake')
  @ReturnsNothing()
  ownMistake() {
    throw new Error('A mistake without a query');
  }
}

@Module({ controllers: [FailingController] })
class FailingModule {}

const test = base.extend<{ system: TestSystem; log: () => string }>({
  // eslint-disable-next-line no-empty-pattern
  system: async ({}, use) => {
    const system = await startTestSystem({ modules: [FailingModule] });
    await use(system);
    await system.stop();
  },
  // eslint-disable-next-line no-empty-pattern
  log: async ({}, use) => {
    let written = '';
    const keep = (text: unknown) => ((written += String(text)), true);
    const spies = [
      vi.spyOn(process.stdout, 'write').mockImplementation(keep),
      vi.spyOn(process.stderr, 'write').mockImplementation(keep),
      vi.spyOn(console, 'error').mockImplementation(keep),
    ];
    await use(() => written);
    for (const spy of spies) spy.mockRestore();
  },
});

test.for([
  { path: 'cast', code: '22P02' },
  { path: 'duplicate', code: '23505' },
  { path: 'wrapped', code: '22P02' },
])(
  'a failed query ($path) is logged without its values',
  async ({ path, code }, { system, log }) => {
    expect((await system.client().get(`/api/failing/${path}`)).status).toBe(500);

    // What a developer needs is there: the reason, the query and the place in the code.
    expect(log()).toContain(code);
    expect(log()).toMatch(/SELECT \$1/);
    expect(log()).toContain('server-log.test.ts');
    for (const value of ['Hana', 'Addis:1:1', ADMINISTRATOR.username]) {
      expect(log()).not.toContain(value);
    }
  },
);

test('a person whom the database refuses stays out of the log', async ({ system, log }) => {
  const officer = await signInWith(system, { role: 'records_officer' });
  // A constraint of the test's own, so that no check of the input can come first. PostgreSQL then
  // repeats the whole row in its answer.
  await queryAsOwner(
    system.database,
    "ALTER TABLE people.person_record ADD CONSTRAINT refused CHECK (given_name <> 'Yonas')",
  );
  const person = {
    ...YONAS,
    personal: { ...YONAS.personal, baptismalName: 'Gebre Mariam', placeOfBirth: 'Gimbi' },
    contact: {
      ...YONAS.contact,
      address: { landmark: 'Behind the mill' },
      emergencyContact: { name: 'Sara Girma', phone: '0933 00 00 01' },
    },
  };

  expect((await officer.post('/api/people', person)).status).toBe(500);

  expect(log()).toContain('23514');
  expect(log()).toContain('insert into "people"."person"');
  for (const value of [
    ...['Yonas', 'Tesfaye', 'Bekele', 'Gebre', 'Gimbi', 'mill', 'Sara'],
    ...['911234567', '933000001', '2007-09-12'],
  ]) {
    expect(log()).not.toContain(value);
  }
});

test('a file that cannot be kept stays out of the log', async ({ system, log }) => {
  const officer = await signInWith(system, { role: 'records_officer' });
  await queryAsOwner(
    system.database,
    'ALTER TABLE import.row ADD CONSTRAINT refused CHECK (number < 3)',
  );

  const { status } = await officer.upload(
    '/api/import/batches',
    peopleFile(YONAS_ROW, HANA_ROW),
    'Children of Gimbi.xlsx',
  );
  expect(status).toBe(500);

  expect(log()).toContain('23514');
  for (const value of ['Yonas', 'Hana', 'Alemu', 'Sara', '933000001', '911234567', 'Gimbi']) {
    expect(log()).not.toContain(value);
  }
  // Nothing of it is left either.
  expect((await officer.get('/api/import/batches')).body.items).toEqual([]);
});

test('a file that cannot be read leaves the place in the program, and nothing from the file', async ({
  system,
  log,
}) => {
  const officer = await signInWith(system, { role: 'records_officer' });
  const file = peopleFile(HANA_ROW);
  // Within the compressed texts of the sheet, so that unpacking fails.
  const sheet = Buffer.from(file).indexOf('xl/worksheets/sheet1.xml');
  file.fill(0xff, sheet + 60, sheet + 90);

  const { body } = await officer.upload('/api/import/batches', file, 'Gimbi.xlsx');
  expect(body.code).toBe('import.damaged');

  expect(log()).toContain('A file could not be read. Error');
  expect(log()).toContain('workbook.ts');
  for (const value of ['Hana', 'Gimbi']) expect(log()).not.toContain(value);
});

test('other errors are logged as they are', async ({ system, log }) => {
  expect((await system.client().get('/api/failing/own-mistake')).status).toBe(500);

  expect(log()).toContain('A mistake without a query');
  expect(log()).toContain('server-log.test.ts');
});

test('a command that fails keeps the values to itself as well', async ({ system }) => {
  await queryAsOwner(system.database, "UPDATE identity.role_grant SET role = 'auditor'");
  await queryAsOwner(system.database, 'REVOKE INSERT ON identity.account FROM wbssms_app');

  const { exitCode, output } = await runCommand('setup', system.database, {
    username: 'bekele',
    password: 'made-up-passphrase',
  });

  expect(exitCode).toBe(1);
  expect(output).toContain('42501');
  for (const value of ['bekele', 'made-up', 'argon2']) expect(output).not.toContain(value);
});
