import { afterEach, beforeEach, expect, test } from 'vitest';
import { cancel, cardOf, codesOf, ExampleScannerModule, print, scan } from '../support/cards.ts';
import type { TestClient } from '../support/client.ts';
import { answerTo, leave, linkAccount, record, signInAsHrHead } from '../support/decisions.ts';
import { PERMANENT_FORM, registerMember } from '../support/membership.ts';
import { answerFrom, comparisonOf, join, merge } from '../support/merging.ts';
import { register, YONAS } from '../support/people.ts';
import { startTestSystem, type TestSystem } from '../support/system.ts';
import { createUser, signInWith } from '../support/users.ts';

/** The cards and user accounts of two records that are joined. */

let system: TestSystem;
let officer: TestClient;
beforeEach(async () => {
  system = await startTestSystem({ modules: [ExampleScannerModule] });
  officer = await signInWith(system, { role: 'records_officer' });
});
afterEach(() => system.stop());

test('both cards go on working, and a lost one stops both', async () => {
  const [kept, merged] = [await register(officer, YONAS), await register(officer, YONAS)];
  const [code, otherCode] = await codesOf(officer, kept, merged);

  await join(officer, { kept, merged });

  for (const text of [code!, otherCode!]) {
    expect(await scan(officer, text)).toEqual({ personId: kept, isCancelled: false });
  }
  const card = await cardOf(officer, kept);
  expect(card.otherCards).toBe(1);
  expect(await codesOf(officer, kept)).toEqual([code]);

  await cancel(officer, kept, card.code.id);

  for (const text of [code!, otherCode!]) {
    expect(await scan(officer, text)).toEqual({ personId: kept, isCancelled: true });
  }
  const [next] = await codesOf(officer, kept);
  expect([code, otherCode]).not.toContain(next);
});

test('the card of the other goes on if the kept record has none that works', async () => {
  const [kept, merged] = [await register(officer, YONAS), await register(officer, YONAS)];
  const [lost, code] = await codesOf(officer, kept, merged);
  await cancel(officer, kept, (await cardOf(officer, kept)).code.id);

  await join(officer, { kept, merged });

  expect(await codesOf(officer, kept)).toEqual([code]);
  expect(await scan(officer, lost!)).toEqual({ personId: kept, isCancelled: true });
  expect((await print(officer, [merged])).body.code).toBe('people.merged');
});

test('an HR Head cannot decide about themselves after a merge either', async () => {
  const head = await signInAsHrHead(system);
  const { id: account, credentials } = await createUser(
    await system.signInAsAdministrator(),
    'selam',
    [{ role: 'hr_head' }],
  );
  const { id: own } = await registerMember(officer, YONAS, PERMANENT_FORM);
  const { id: written } = await registerMember(officer, YONAS, PERMANENT_FORM);
  const other = await register(officer, { ...YONAS, givenName: 'Abel' });
  await linkAccount(system, account, own);
  // A link that has ended counts as well.
  await linkAccount(system, account, other);
  const selam = await system.signIn(credentials);
  expect(await answerTo(selam, written, leave('2026-12-20'))).toEqual([204]);
  await record(head, own, leave('2026-12-20'));

  await answerFrom(head, own, written);
  await join(officer, { kept: written, merged: own });

  const ended = await answerTo(selam, written, leave('2026-12-20'));
  expect(ended).toEqual([403, 'app.no_access']);
  const users = (await (await system.signInAsAdministrator()).get('/api/users')).body.items;
  expect(users.find(({ id }: { id: string }) => id === account).person.id).toBe(other);
});

test('an account leads to the person who is kept', async () => {
  const [kept, merged] = [await register(officer, YONAS), await register(officer, YONAS)];
  const administrator = await system.signInAsAdministrator();
  const { id } = await createUser(administrator, 'yonas');
  await linkAccount(system, id, merged);
  await join(officer, { kept, merged });
  const { items } = (await administrator.get('/api/users')).body;
  expect(items.find((user: { id: string }) => user.id === id).person.id).toBe(kept);
});

test('nobody joins their own record with another one', async () => {
  const { id, credentials } = await createUser(await system.signInAsAdministrator(), 'selam', [
    { role: 'records_officer' },
  ]);
  const [kept, merged] = [await register(officer, YONAS), await register(officer, YONAS)];
  await linkAccount(system, id, merged);
  await linkAccount(system, id, null);
  const selam = await system.signIn(credentials);
  expect((await comparisonOf(selam, kept, merged)).blockedBy).toBe('own_record');
  expect((await merge(selam, { kept, merged })).status).toBe(403);
  await join(officer, { kept, merged });
});
