import type { Role } from '@wbssms/shared/identity';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { auditEntries } from '../support/audit.ts';
import type { TestClient } from '../support/client.ts';
import {
  answerTo,
  leave,
  linkAccount,
  move,
  possible,
  record,
  signInAsHrHead,
  termination,
  toSpecialRegular,
} from '../support/decisions.ts';
import { CHILD_FORM, PERMANENT_FORM, registerMember, standingOf } from '../support/membership.ts';
import { bornOn, HANA, register, YONAS } from '../support/people.ts';
import { JUNIORS } from '../support/settings.ts';
import { startTestSystem, type TestSystem } from '../support/system.ts';
import { CHILDREN, createUser, type GrantDetails, signInWith } from '../support/users.ts';

/** Who may record decisions, and about whom. */

const TODAY = '2026-12-20';
const NO_ACCESS = [403, 'app.no_access'];
let system: TestSystem;
let almaz: TestClient;
let officer: TestClient;
beforeAll(async () => {
  system = await startTestSystem();
  almaz = await system.signInAsAdministrator();
  officer = await signInWith(system, { role: 'records_officer' });
});
afterAll(() => system.stop());

const newMember = async (person: object = YONAS, form: object = PERMANENT_FORM) =>
  (await registerMember(officer, person, form)).id;

/** A new account with these roles, for this Person or for nobody. */
async function account(personId: string | null, ...grants: GrantDetails[]) {
  const username = `user-${crypto.randomUUID().slice(0, 8)}`;
  const user = await createUser(almaz, username, grants);
  if (personId) await linkAccount(system, user.id, personId);
  return { id: user.id, browser: await system.signIn(user.credentials) };
}

/** Tries each kind of decision, and asks what could be decided. */
async function attempts(browser: TestClient, personId: string) {
  const asked = await browser.get(`/api/people/${personId}/decisions?on=${TODAY}`);
  return {
    asked: asked.status,
    answers: [
      await answerTo(browser, personId, leave(TODAY)),
      await answerTo(browser, personId, toSpecialRegular(TODAY)),
      await answerTo(browser, personId, move(JUNIORS, TODAY)),
    ],
  };
}

test.each([
  { role: 'system_administrator' },
  { role: 'records_officer' },
  { role: 'hr_officer' },
  { role: 'attendance_operator' },
  { role: 'section_head', sectionId: CHILDREN },
  { role: 'auditor' },
] as { role: Role; sectionId?: string }[])('$role records no decision', async (grant) => {
  const hana = await newMember(HANA, CHILD_FORM);
  const { browser } = await account(await register(officer, YONAS), grant);

  expect(await attempts(browser, hana)).toEqual({
    asked: 403,
    answers: [NO_ACCESS, NO_ACCESS, NO_ACCESS],
  });
  expect(await standingOf(officer, hana)).toMatchObject({ status: 'active' });
});

test('someone who is not signed in records no decision', async () => {
  const hana = await newMember(HANA, CHILD_FORM);
  const nobody = system.client();

  expect(await answerTo(nobody, hana, leave(TODAY))).toEqual([401, 'identity.not_signed_in']);
  expect((await nobody.get(`/api/people/${hana}/timeline`)).status).toBe(401);
});

test('an HR Head records decisions about anyone, or only in their Section', async () => {
  const hana = await newMember(HANA, CHILD_FORM);
  const yonas = await newMember();
  const ofSchool = await signInAsHrHead(system);
  const ofChildren = await signInAsHrHead(system, CHILDREN);

  expect(await answerTo(ofSchool, yonas, leave(TODAY))).toEqual([204]);
  expect(await answerTo(ofChildren, hana, leave(TODAY))).toEqual([204]);
  // Whether someone is elsewhere or nowhere at all makes no difference.
  for (const id of [yonas, crypto.randomUUID()]) {
    expect((await attempts(ofChildren, id)).answers).toEqual([NO_ACCESS, NO_ACCESS, NO_ACCESS]);
  }
  expect(await answerTo(ofSchool, crypto.randomUUID(), leave(TODAY))).toEqual([
    404,
    'people.person_not_found',
  ]);
  // They may let someone go to another Section, and then have no more say.
  await record(ofChildren, hana, move(JUNIORS, TODAY));
  expect(await answerTo(ofChildren, hana, move(CHILDREN, TODAY))).toEqual(NO_ACCESS);
});

describe('an HR Head cannot decide about themselves', () => {
  const refused = async (browser: TestClient, personId: string, blockedBy: string) => {
    const before = (await auditEntries(system, 'identity.access_refused')).length;
    expect(await possible(browser, personId, TODAY)).toMatchObject({
      ...{ blockedBy, statuses: [], categories: [], sections: [] },
    });
    expect((await attempts(browser, personId)).answers).toEqual([NO_ACCESS, NO_ACCESS, NO_ACCESS]);
    expect(await answerTo(browser, personId, await termination(browser, TODAY))).toEqual(NO_ACCESS);
    const entries = (await auditEntries(system, 'identity.access_refused')).slice(before);
    expect(entries.map(({ person_id }) => person_id)).toEqual(Array(4).fill(personId));
  };

  test('and each attempt is logged', async () => {
    const own = await newMember();
    const { browser } = await account(own, { role: 'hr_head' });

    await refused(browser, own, 'own_record');

    const other = await newMember();
    expect((await possible(browser, other, TODAY)).blockedBy).toBeNull();
    expect(await answerTo(browser, other, leave(TODAY))).toEqual([204]);
  });

  test('not with the other roles that they have, either', async () => {
    const own = await newMember();
    const { browser } = await account(
      own,
      ...[{ role: 'hr_head' }, { role: 'hr_officer' }, { role: 'system_administrator' }].map(
        (grant) => grant as GrantDetails,
      ),
    );

    await refused(browser, own, 'own_record');
  });

  test('not after the link to their account is taken away or changed', async () => {
    const own = await newMember();
    const other = await newMember();
    const { id, browser } = await account(own, { role: 'hr_head' });

    await linkAccount(system, id, null);
    await refused(browser, own, 'own_record');
    // Nor about anyone else, while nobody knows who they are.
    await refused(browser, other, 'user_unknown');

    await linkAccount(system, id, await newMember());
    await refused(browser, own, 'own_record');
    expect(await answerTo(browser, other, leave(TODAY))).toEqual([204]);
  });

  test('not with a second account, whether it is linked or not', async () => {
    const own = await newMember();
    const first = await account(own, { role: 'hr_head' });
    const second = await account(null, { role: 'hr_head' });

    await refused(first.browser, own, 'own_record');
    await refused(second.browser, own, 'user_unknown');
    await linkAccount(system, second.id, own);
    await refused(second.browser, own, 'own_record');
  });

  test('not even as a System Administrator who changes their own link', async () => {
    const own = await newMember();
    const { id, browser } = await account(
      own,
      { role: 'hr_head' },
      { role: 'system_administrator' },
    );

    for (const personId of [null, await newMember()]) {
      const { status, body } = await browser.put(`/api/users/${id}/person`, { personId });
      expect([status, body.code]).toEqual([409, 'identity.own_link']);
    }
    await refused(browser, own, 'own_record');
  });
});

test('another HR Head decides about an HR Head', async () => {
  const own = await newMember(bornOn(YONAS, '1980-01-01'));
  await account(own, { role: 'hr_head' });

  await record(await signInAsHrHead(system), own, leave(TODAY));

  expect(await standingOf(officer, own)).toMatchObject({ status: 'on_leave' });
});
