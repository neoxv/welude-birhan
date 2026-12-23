import { randomUUID } from 'node:crypto';
import pg from 'pg';
import { GenericContainer, Wait } from 'testcontainers';
import { APPLICATION_ACCOUNT, migrate } from '../../src/platform/database/migrate.ts';

const TEMPLATE = 'wbssms_template';
const PASSWORD = 'test-only';

/** Where the test server is. Set for the whole run, and inherited by the test workers. */
const SERVER = 'TEST_POSTGRES_URL';

/**
 * Starts a throwaway PostgreSQL on a free port and migrates a template database in it.
 * Every run has its own server, so runs in different worktrees never meet.
 */
export async function startPostgres(): Promise<{ stop: () => Promise<void> }> {
  const container = await new GenericContainer('postgres:18-alpine')
    .withEnvironment({ POSTGRES_PASSWORD: PASSWORD })
    .withTmpFs({ '/var/lib/postgresql': 'rw' })
    // The data is thrown away, so waiting for the disk would only slow the tests down.
    .withCommand([
      ...['postgres', '-c', 'fsync=off', '-c', 'synchronous_commit=off'],
      ...['-c', 'full_page_writes=off', '-c', 'max_connections=300'],
    ])
    .withExposedPorts(5432)
    // It says so once while initialising and again when it is really ready.
    .withWaitStrategy(Wait.forLogMessage('database system is ready to accept connections', 2))
    .start();
  process.env[SERVER] =
    `postgres://postgres:${PASSWORD}@${container.getHost()}:${container.getMappedPort(5432)}/postgres`;

  await onServer((server) => server.query(`CREATE DATABASE ${TEMPLATE}`));
  await migrate({ ownerUrl: ownerUrl(TEMPLATE), applicationUrl: applicationUrl(TEMPLATE) });
  return { stop: async () => void (await container.stop()) };
}

export interface TestDatabase {
  /** Connects as the application, with the rights it has in production. */
  applicationUrl: string;
  /** Connects as the owner. Only for proving what is stored, or that the database refuses something. */
  ownerUrl: string;
  drop: () => Promise<void>;
}

/** A migrated, empty database that belongs to the caller alone. */
export async function createDatabase(): Promise<TestDatabase> {
  const name = `test_${randomUUID().replaceAll('-', '')}`;
  await onServer((server) => server.query(`CREATE DATABASE ${name} TEMPLATE ${TEMPLATE}`));
  return {
    applicationUrl: applicationUrl(name),
    ownerUrl: ownerUrl(name),
    drop: () => onServer((server) => server.query(`DROP DATABASE ${name} WITH (FORCE)`)),
  };
}

function ownerUrl(database: string): string {
  const url = new URL(serverUrl());
  url.pathname = database;
  return url.href;
}

function applicationUrl(database: string): string {
  const url = new URL(ownerUrl(database));
  url.username = APPLICATION_ACCOUNT;
  return url.href;
}

function serverUrl(): string {
  const url = process.env[SERVER];
  if (!url) throw new Error(`${SERVER} is not set: start the tests with the npm scripts`);
  return url;
}

async function onServer(work: (client: pg.Client) => Promise<unknown>): Promise<void> {
  const client = new pg.Client({ connectionString: serverUrl() });
  await client.connect();
  try {
    await work(client);
  } finally {
    await client.end();
  }
}

/** Looks behind the API, only for what must be true of the stored data itself. */
export async function queryAsOwner(database: TestDatabase, sql: string): Promise<unknown[]> {
  const client = new pg.Client({ connectionString: database.ownerUrl });
  await client.connect();
  try {
    return (await client.query(sql)).rows;
  } finally {
    await client.end();
  }
}
