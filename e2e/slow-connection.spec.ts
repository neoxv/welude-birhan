import { makeSchool, type School } from './support/school.ts';
import { expect, type Locator, type Page, signIn, test as base } from './support/test.ts';

/**
 * A page asks for several things at once. On a slow connection, what comes last must not push away
 * what somebody is about to press: the click would then be lost, or hit something else.
 */

const test = base.extend<object, { school: School }>({
  school: [
    async ({ playwright, system }, use) => {
      await system.setClock('2026-12-20T07:30:00Z');
      const request = await playwright.request.newContext({ baseURL: system.url });
      await use(await makeSchool(request));
      await request.dispose();
    },
    { scope: 'worker' },
  ],
});
test.beforeEach(({ system }) => system.setClock('2026-12-20T07:30:00Z'));
// The other tests of a worker share its clock.
test.afterEach(({ system }) => system.setClock('2026-12-20T07:30:00Z'));

/** Lets this answer come long after all others. Gives what waits until the page has shown it. */
async function delay(page: Page, path: string, body?: object): Promise<() => Promise<void>> {
  // Nothing of the page before is still to come.
  await page.goto('about:blank');
  const shown = page.waitForResponse((response) => new URL(response.url()).pathname === path);
  await page.route(
    ({ pathname }) => pathname === path,
    async (route) => {
      await new Promise((resolve) => setTimeout(resolve, 1_000));
      await route.fulfill(body ? { json: body } : { response: await route.fetch() });
    },
  );
  return async () => {
    await (await shown).finished();
    await page.waitForTimeout(100);
  };
}

/** Presses as soon as there is something to press, and lets go when everything has come. */
async function pressAtOnce(page: Page, link: Locator, everythingCame: () => Promise<void>) {
  await expect(link).toBeVisible();
  await link.scrollIntoViewIfNeeded();
  const { x, y, width, height } = (await link.boundingBox())!;
  await page.mouse.move(x + width / 2, y + height / 2);
  await page.mouse.down();
  await everythingCame();
  await page.mouse.up();
}

test('an entry of the audit log opens although the filters come late', async ({ page, school }) => {
  await signIn(page, school.users.auditor);
  const everythingCame = await delay(page, '/api/audit-log/filters');
  await page.goto('/audit?action=identity.role_granted');

  await pressAtOnce(page, page.getByRole('row').nth(1).getByRole('link'), everythingCame);

  await expect(page.getByRole('complementary', { name: 'The open entry' })).toBeVisible();
});

test('a Session opens although those left open come late', async ({ page, school, system }) => {
  await system.setClock('2026-12-24T09:00:00Z');
  await signIn(page, school.users.attendance_operator);
  const everythingCame = await delay(page, '/api/attendance/left-open-sessions');
  await page.goto('/attendance/sessions?week=2026-12-14');

  const table = page.getByRole('table', { name: 'Sessions' });
  await pressAtOnce(page, table.getByRole('link').first(), everythingCame);

  await expect(page).toHaveURL(/\/attendance\/sessions\/[0-9a-f-]{36}$/);
});

test('a member opens from the report although the filters come late', async ({ page, school }) => {
  await signIn(page, school.users.records_officer);
  const everythingCame = await delay(page, '/api/lists');
  await page.goto('/reports/members');

  const table = page.getByRole('table', { name: 'List of Members and Learners' });
  await pressAtOnce(page, table.getByRole('link').first(), everythingCame);

  await expect(page).toHaveURL(/\/members\/[0-9a-f-]{36}/);
});

test('someone to follow up opens from the home page although a longer list comes late', async ({
  page,
  school,
}) => {
  // The lists stand one below the other.
  await page.setViewportSize({ width: 412, height: 800 });
  await signIn(page, school.users.records_officer);
  const person = (id: string) => ({
    ...{ id, givenName: 'Hana', fatherName: 'Dawit', grandfatherName: 'Alemu' },
    ...{ memberNumber: 'C190001', sectionId: null },
    ...{ isLearner: false, isFormerLearner: false },
    ...{ category: 'child', status: 'active' },
  });
  const listOf = (items: object[]) => ({ items, total: items.length, pageSize: 50 });
  const waiting = Array.from({ length: 5 }, () => ({
    ...person(crypto.randomUUID()),
    ...{ turned18On: '2026-12-01', isApproximate: false },
  }));
  await page.route('**/api/follow-up/birth-dates*', (route) =>
    route.fulfill({ json: listOf([{ ...person(school.child), isCertainly18: false }]) }),
  );
  const everythingCame = await delay(page, '/api/follow-up/turned-18', listOf(waiting));
  await page.goto('/');

  const review = page.getByRole('region', { name: 'Birth date to review' });
  await pressAtOnce(page, review.getByRole('link', { name: 'Hana' }), everythingCame);

  await expect(page).toHaveURL(new RegExp(`/members/${school.child}`));
});

test('the template is saved although the files checked before come late', async ({
  page,
  school,
}) => {
  await signIn(page, school.users.records_officer);
  const everythingCame = await delay(page, '/api/import/batches');
  await page.goto('/members/import');

  const file = page.waitForEvent('download');
  await pressAtOnce(
    page,
    page.getByRole('button', { name: 'Download the template' }),
    everythingCame,
  );

  await file;
});
