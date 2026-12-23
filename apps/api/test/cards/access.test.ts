import type { Role } from '@wbssms/shared/identity';
import { afterAll, beforeAll, expect, test } from 'vitest';
import { auditEntries } from '../support/audit.ts';
import { cancel, cardOf, print, printed } from '../support/cards.ts';
import type { TestClient } from '../support/client.ts';
import { bornOn, HANA, register, YONAS } from '../support/people.ts';
import { startTestSystem, type TestSystem } from '../support/system.ts';
import { CHILDREN, signInWith, YOUTH } from '../support/users.ts';

/** Who may see, print and cancel cards. */

let system: TestSystem;
let hana: string;
let yonas: string;
let baby: string;
beforeAll(async () => {
  system = await startTestSystem();
  const officer = await signInWith(system, { role: 'records_officer' });
  hana = await register(officer, HANA);
  yonas = await register(officer, YONAS);
  baby = await register(officer, bornOn(HANA, '2025-01-01'));
});
afterAll(() => system.stop());

/** Every route, for one person. */
async function tryAll(browser: TestClient, id: string, sectionId: string) {
  const answers = [
    await browser.get(`/api/cards?sectionId=${sectionId}`),
    await browser.get(`/api/people/${id}/card`),
    await print(browser, [id]),
    // Printing has given them a code if they had none.
    await cancel(browser, id, (await cardOf(browser, id)).code?.id ?? crypto.randomUUID()),
  ];
  return answers.map(({ status }) => status);
}
const ALLOWED = [200, 200, 200, 204];
const REFUSED = [403, 403, 403, 403];

test.each<{ role: Role; allowed: boolean }>([
  { role: 'system_administrator', allowed: false },
  { role: 'records_officer', allowed: true },
  { role: 'hr_officer', allowed: true },
  { role: 'hr_head', allowed: false },
  { role: 'attendance_operator', allowed: false },
  { role: 'section_head', allowed: false },
  { role: 'auditor', allowed: false },
])('$role', async ({ role, allowed }) => {
  const browser = await signInWith(system, {
    role,
    ...(role === 'section_head' && { sectionId: CHILDREN }),
  });

  expect(await tryAll(browser, hana, CHILDREN)).toEqual(allowed ? ALLOWED : REFUSED);
});

test('nobody who has not signed in reaches a card', async () => {
  expect(await tryAll(system.client(), hana, CHILDREN)).toEqual([401, 401, 401, 401]);
});

test.each<Role>(['records_officer', 'hr_officer'])(
  '%s limited to one Section handles the cards of that Section only',
  async (role) => {
    const browser = await signInWith(system, { role, sectionId: CHILDREN });

    expect(await tryAll(browser, hana, CHILDREN)).toEqual(ALLOWED);
    expect(await tryAll(browser, yonas, YOUTH)).toEqual(REFUSED);
    // Someone without a Section, and an id that belongs to nobody, are refused alike.
    for (const id of [baby, crypto.randomUUID()]) {
      const { status, body } = await print(browser, [id]);
      expect([status, body.code]).toEqual([403, 'app.no_access']);
    }
  },
);

test('one person from elsewhere refuses the whole file, and prints and issues nothing', async () => {
  const browser = await signInWith(system, { role: 'records_officer', sectionId: CHILDREN });
  const before = (await auditEntries(system, 'cards.printed')).length;

  const { status, body } = await print(browser, [hana, yonas]);

  expect([status, body.code]).toEqual([403, 'app.no_access']);
  expect(await auditEntries(system, 'cards.printed')).toHaveLength(before);
  const refusal = (await auditEntries(system, 'identity.access_refused')).at(-1);
  expect(refusal?.person_id).toBe(yonas);
});

test('someone with several Sections prints for each of them in one file', async () => {
  const browser = await signInWith(
    system,
    { role: 'records_officer', sectionId: CHILDREN },
    { role: 'hr_officer', sectionId: YOUTH },
  );

  const [page] = await printed(browser, hana, yonas);

  expect(page!.codes).toHaveLength(2);
});
