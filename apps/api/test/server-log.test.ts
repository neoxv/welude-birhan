import { Controller, Get, Inject, Logger, Module } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { expect, test as base, vi } from 'vitest';
import { Public } from '../src/platform/access.ts';
import { ReturnsNothing } from '../src/platform/contract.ts';
import { Database } from '../src/platform/database/database.ts';
import { queryAsOwner } from './support/postgres.ts';
import { runCommand } from './support/run-command.ts';
import { ADMINISTRATOR, startTestSystem, type TestSystem } from './support/system.ts';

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
