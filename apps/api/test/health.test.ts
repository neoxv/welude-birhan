import { expect } from 'vitest';
import { test } from './support/test.ts';

test('the health check answers without signing in', async ({ system }) => {
  const { status, body } = await system.client().get('/api/health');

  expect(status).toBe(200);
  expect(body).toEqual({ status: 'ok' });
});
