import { expect } from 'vitest';
import { Database } from '../../src/platform/database/database.ts';
import { test } from '../support/test.ts';

/** The proxy keeps a connection to the API for 2 minutes after its last request, to use it again. */
const PROXY_KEEPS_SECONDS = 120;

test('the API does not close a connection that the proxy may still use', async ({ system }) => {
  const { headers } = await system.client().get('/api/health');
  // What the server promises, and keeps to.
  const [, seconds] = /timeout=(\d+)/.exec(headers.get('keep-alive') ?? '') ?? [];
  expect(Number(seconds)).toBeGreaterThan(PROXY_KEEPS_SECONDS);
});

test('PostgreSQL does not spend longer on compiling a query than on answering it', async ({
  system,
}) => {
  const database = new Database(system.database.applicationUrl);
  try {
    const { rows } = await database.connection.execute('SHOW jit');
    expect(rows).toEqual([{ jit: 'off' }]);
  } finally {
    await database.onApplicationShutdown();
  }
});
