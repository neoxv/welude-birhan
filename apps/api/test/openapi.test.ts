import { expect } from 'vitest';
import { test } from './support/test.ts';

test('the API publishes an OpenAPI description anyone can read', async ({ system }) => {
  const { status, body } = await system.client().get('/api/openapi.json');

  expect(status).toBe(200);
  expect(body.openapi).toMatch(/^3\./);
  expect(Object.keys(body.paths['/api/session'])).toEqual(
    expect.arrayContaining(['post', 'get', 'delete']),
  );
});

test('the description says what each request needs and what comes back', async ({ system }) => {
  const { body } = await system.client().get('/api/openapi.json');
  const signIn = body.paths['/api/session'].post;

  const request = signIn.requestBody.content['application/json'].schema;
  expect(Object.keys(request.properties)).toEqual(['username', 'password', 'code']);
  expect(request.required).toEqual(['username', 'password']);

  const response = signIn.responses['201'].content['application/json'].schema;
  expect(Object.keys(response.properties)).toEqual([
    'user',
    'signedInAt',
    'idleMinutes',
    'mustSetUpTwoStep',
    'today',
  ]);
  expect(signIn.responses['401'].content['application/json'].schema.properties).toHaveProperty(
    'code',
  );
});
