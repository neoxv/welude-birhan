import { expect } from 'vitest';
import { HANA, register, YONAS } from '../support/people.ts';
import { test } from '../support/test.ts';
import { signInWith } from '../support/users.ts';

test('no browser keeps an answer, whatever it is', async ({ system }) => {
  const officer = await signInWith(system, { role: 'records_officer' });
  const id = await register(officer, HANA);

  for (const [status, answer] of [
    [200, await officer.get(`/api/people/${id}`)],
    [201, await officer.post('/api/people', YONAS)],
    [409, await officer.post('/api/people', HANA)],
    [400, await officer.post('/api/people', {})],
    [401, await system.client().get('/api/people')],
    [403, await officer.get('/api/users')],
    [404, await officer.get('/api/nothing-here')],
    [204, await officer.delete('/api/session')],
  ] as const) {
    expect([answer.status, answer.headers.get('cache-control')]).toEqual([status, 'no-store']);
  }
});
