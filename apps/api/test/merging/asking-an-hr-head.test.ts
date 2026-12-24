import { expect } from 'vitest';
import { auditEntries } from '../support/audit.ts';
import type { TestClient } from '../support/client.ts';
import { leave, linkAccount, record, signInAsHrHead } from '../support/decisions.ts';
import { PERMANENT_FORM, registerMember } from '../support/membership.ts';
import { answerFrom, comparisonOf, join, pairsFor } from '../support/merging.ts';
import { bornOn, register, YONAS } from '../support/people.ts';
import type { TestSystem } from '../support/system.ts';
import { test } from '../support/test.ts';
import { createUser, signInWith, YOUTH } from '../support/users.ts';

/** How a pair gets into the list of the HR Heads that is not there by itself. */

const ADULT = bornOn(YONAS, '1975-01-01');

/** Two Memberships that do not agree, which an officer has taken for two people. */
async function start(system: TestSystem) {
  const officer = await signInWith(system, { role: 'records_officer' });
  const head = await signInAsHrHead(system);
  const { id: one } = await registerMember(officer, ADULT, PERMANENT_FORM);
  const { id: other } = await registerMember(officer, ADULT, PERMANENT_FORM);
  await record(head, other, leave('2026-12-20'));
  await notDuplicate(officer, one, other);
  return { officer, head, one, other };
}
const notDuplicate = (browser: TestClient, one: string, other: string) =>
  browser.post('/api/duplicate-pairs/not-duplicate', { one, other });
const ask = (browser: TestClient, one: string, other: string) =>
  browser.post('/api/duplicate-pairs/hr-head-request', { one, other });
const isListedFor = async (browser: TestClient, one: string, other: string) =>
  (await pairsFor(browser)).some(({ people }) =>
    people.every(({ id }) => [one, other].includes(id)),
  );

test('a pair that was taken for two people reaches the HR Heads once an officer asks', async ({
  system,
}) => {
  const { officer, head, one, other } = await start(system);
  expect(await isListedFor(head, one, other)).toBe(false);
  expect((await comparisonOf(officer, one, other)).isListed).toBe(false);

  expect((await ask(officer, one, other)).status).toBe(204);
  expect((await ask(officer, other, one)).status).toBe(204);

  expect(await isListedFor(head, one, other)).toBe(true);
  expect((await comparisonOf(officer, one, other)).isListed).toBe(true);
  const entries = await auditEntries(system, 'merging.hr_head_asked');
  expect(entries.map(({ person_id }) => person_id).sort()).toEqual([one, other].sort());

  await answerFrom(head, one, other, { rightId: one });
  expect(await isListedFor(head, one, other)).toBe(false);
  // The officer who asked finds it, to join them now.
  expect(await isListedFor(officer, one, other)).toBe(true);
  await join(officer, { kept: one, merged: other });
  expect(await isListedFor(officer, one, other)).toBe(false);
});

test('so does a pair whose names are not alike', async ({ system }) => {
  const { officer, head, one } = await start(system);
  const { id: third } = await registerMember(
    officer,
    { ...ADULT, givenName: 'Marta', contact: { phones: ['0911 98 76 54'] } },
    PERMANENT_FORM,
  );
  await record(head, third, leave('2026-12-20'));
  expect((await ask(officer, one, third)).status).toBe(204);
  expect(await isListedFor(head, one, third)).toBe(true);
});

test('it leaves the list if an officer says once more that they are two people', async ({
  system,
}) => {
  const { officer, head, one, other } = await start(system);
  await ask(officer, one, other);
  await notDuplicate(officer, one, other);
  expect(await isListedFor(head, one, other)).toBe(false);
  await ask(officer, one, other);
  expect(await isListedFor(head, one, other)).toBe(true);
});

test('nobody asks who could not join them, or if there is nothing to decide', async ({
  system,
}) => {
  const { officer, head, one, other } = await start(system);
  expect((await ask(head, one, other)).status).toBe(403);
  const elsewhere = await signInWith(system, { role: 'records_officer', sectionId: YOUTH });
  const learner = await register(officer, { ...ADULT, sectionId: YOUTH });
  expect((await ask(elsewhere, one, learner)).status).toBe(403);
  const { status, body } = await ask(officer, one, learner);
  expect([status, body.code]).toEqual([409, 'merging.nothing_to_decide']);

  const { id, credentials } = await createUser(await system.signInAsAdministrator(), 'yonas', [
    { role: 'records_officer' },
  ]);
  await linkAccount(system, id, one);
  expect((await ask(await system.signIn(credentials), one, other)).status).toBe(403);
});
