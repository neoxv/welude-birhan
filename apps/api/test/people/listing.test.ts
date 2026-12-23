import { expect } from 'vitest';
import { register, YONAS } from '../support/people.ts';
import { test } from '../support/test.ts';
import { signInWith } from '../support/users.ts';

test('the register is read page by page, ordered by name', async ({ system }) => {
  const officer = await signInWith(system, { role: 'records_officer' });
  const letters = [...'ABCDEFGHIJKLMNOPQRSTUVWXYZ'];
  for (const letter of letters.toReversed()) {
    await register(officer, { ...YONAS, givenName: `${letter}bel` });
    await register(officer, { ...YONAS, givenName: `${letter}bel`, fatherName: 'Dawit' });
  }

  const [first, second, third] = await Promise.all(
    ['', '?page=2', '?page=3'].map(async (page) => (await officer.get(`/api/people${page}`)).body),
  );

  expect([first.total, first.pageSize]).toEqual([52, 50]);
  const names = [...first.items, ...second.items].map(
    ({ givenName, fatherName }: typeof YONAS) => `${givenName} ${fatherName}`,
  );
  expect(names).toEqual(
    letters.flatMap((letter) => [`${letter}bel Dawit`, `${letter}bel Tesfaye`]),
  );
  expect(third).toEqual({ items: [], total: 52, pageSize: 50 });
  expect((await officer.get('/api/people?page=0')).status).toBe(400);
});
