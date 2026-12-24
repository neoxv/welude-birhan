import { codeAt } from '../apps/api/test/support/authenticator.ts';
import {
  ADMINISTRATOR,
  expect,
  expectAccessible,
  openMenu,
  signIn,
  test,
  uniqueName,
  type Page,
} from './support/test.ts';
import { uniquePerson } from './support/people.ts';

const NOW = '2026-12-20T09:00:00Z';
const PASSWORD = 'made-up-passphrase';

test.beforeEach(({ system }) => system.setClock(NOW));
test.afterEach(({ system }) => system.protectAccounts(false));

/** Creates a user the quick way, with the administrator's own requests. */
async function newUser(page: Page, name: string, grant?: { role: string; endsOn?: string }) {
  await page.request.post('/api/session', { data: ADMINISTRATOR });
  const credentials = { username: uniqueName(name), password: PASSWORD };
  const { id } = await (await page.request.post('/api/users', { data: credentials })).json();
  if (grant) await page.request.post(`/api/users/${id}/grants`, { data: grant });
  await page.request.delete('/api/session');
  return { ...credentials, id };
}

async function fillIn(page: Page, { username, password }: { username: string; password: string }) {
  await page.getByLabel('Username').fill(username);
  await page.getByLabel('Password').fill(password);
  await page.getByRole('button', { name: 'Sign in' }).click();
}

/** Goes through the setup on the page as someone with a phone would, and gives what they keep. */
async function connectApp(page: Page) {
  await expect(page.getByRole('img', { name: 'QR code for the authenticator app' })).toBeVisible();
  await expectAccessible(page);
  const secret = (await page.locator('code').innerText()).replaceAll(' ', '');
  await page.getByLabel('Code from the app').fill(codeAt(secret, NOW));
  await page.getByLabel('Your password').fill(PASSWORD);
  await page.getByRole('button', { name: 'Turn on two-step sign-in' }).click();
  const codes = page.getByRole('list', { name: 'Your recovery codes' }).getByRole('listitem');
  await expect(codes).toHaveCount(10);
  await expectAccessible(page);
  return { secret, recoveryCodes: await codes.allInnerTexts() };
}

test('a user turns on two-step sign-in and then signs in with a code', async ({ page, system }) => {
  const bekele = await newUser(page, 'bekele');
  await signIn(page, bekele);
  await openMenu(page);
  await page.getByRole('link', { name: `Your account, ${bekele.username}` }).click();
  await expect(page.getByRole('heading', { name: 'Your account' })).toBeVisible();
  await expect(page.getByRole('main')).toContainText('Two-step sign-in is off.');
  await expectAccessible(page);

  await page.getByRole('button', { name: 'Set it up' }).click();
  const { secret, recoveryCodes } = await connectApp(page);
  await page.getByRole('button', { name: 'I have kept them safe' }).click();
  await expect(page.getByRole('main')).toContainText('You have 10 recovery codes left.');

  await page.request.delete('/api/session');
  await page.goto('/login');
  await fillIn(page, bekele);
  await expect(page.getByRole('heading', { name: 'Enter your code' })).toBeVisible();
  await expect(page.getByRole('alert')).toBeHidden();
  await expect(page.getByLabel('Code')).toBeFocused();
  await expectAccessible(page);
  await page.getByLabel('Code').fill('not-a-code');
  await page.keyboard.press('Enter');
  await expect(page.getByRole('alert')).toContainText('This code is wrong');
  await expect(page.getByLabel('Code')).toHaveValue('');

  const later = '2026-12-20T09:01:00Z';
  await system.setClock(later);
  await page.getByLabel('Code').fill(codeAt(secret, later));
  await page.keyboard.press('Enter');
  await expect(page.getByRole('heading', { name: `Welcome, ${bekele.username}` })).toBeVisible();

  await page.request.delete('/api/session');
  await page.goto('/login');
  await fillIn(page, bekele);
  await page.getByLabel('Code').fill(recoveryCodes[0]!);
  await page.keyboard.press('Enter');
  await expect(page.getByRole('heading', { name: `Welcome, ${bekele.username}` })).toBeVisible();

  await page.goto('/account');
  await expect(page.getByRole('main')).toContainText('You have 9 recovery codes left.');
  await page.getByRole('button', { name: 'Turn it off' }).click();
  await expect(page.getByLabel('Your password')).toBeFocused();
  await page.getByLabel('Your password').fill(PASSWORD);
  await page.getByRole('button', { name: 'Turn it off' }).click();
  await expect(page.getByRole('main')).toContainText('Two-step sign-in is off.');
});

test('a System Administrator gets no further than setting it up', async ({ page, system }) => {
  // With an end, because other tests rely on almaz being the only one for good.
  const chaltu = await newUser(page, 'chaltu', {
    role: 'system_administrator',
    endsOn: '2026-12-31',
  });
  await system.protectAccounts(true);
  await signIn(page, chaltu);

  await expect(page.getByRole('heading', { name: 'Set up two-step sign-in' })).toBeVisible();
  await expect(page.getByRole('navigation')).toHaveCount(0);
  await expectAccessible(page);
  await page.goto('/admin/users');
  await page.getByRole('button', { name: 'Set it up' }).click();
  await connectApp(page);
  // The session may be read again at any time, which must not take the codes away.
  await page.evaluate(() => window.dispatchEvent(new Event('visibilitychange')));
  await expect(page.getByRole('heading', { name: 'Your recovery codes' })).toBeVisible();
  await page.getByRole('button', { name: 'I have kept them safe' }).click();

  await expect(page.getByRole('heading', { name: 'Users', exact: true })).toBeVisible();
  await page.goto('/account');
  await expect(page.getByRole('main')).toContainText('so it cannot be turned off');
  await expect(page.getByRole('button', { name: 'Turn it off' })).toBeHidden();
});

test('an unattended page is taken off the screen, and the sign-in page says why', async ({
  page,
  system,
}) => {
  const dawit = await newUser(page, 'dawit');
  await system.protectAccounts(true);
  await page.clock.install();
  await signIn(page, dawit);
  await page.goto('/account');
  await expect(page.getByRole('heading', { name: 'Your account' })).toBeVisible();

  // Working without sending anything, such as on a long form, is not being idle.
  for (const now of ['2026-12-20T09:20:00Z', '2026-12-20T09:40:00Z']) {
    await system.setClock(now);
    await page.clock.runFor('19:00');
    await page.getByLabel('Present password').press('a');
    const told = page.waitForResponse('**/api/session');
    await page.clock.runFor('01:00');
    expect((await told).status()).toBe(200);
  }

  await system.setClock('2026-12-20T10:11:00Z');
  await page.clock.runFor('31:00');

  await expect(page.getByRole('heading', { name: 'Sign in' })).toBeVisible();
  await expect(page.getByRole('status')).toHaveText(
    'You were signed out because you had not used the system for a while. Sign in to go on.',
  );
  await expect(page.getByRole('main')).not.toContainText('Your account');
  await expectAccessible(page);

  await fillIn(page, dawit);
  await expect(page.getByRole('heading', { name: 'Your account' })).toBeVisible();
});

for (const { how, end } of [
  {
    how: 'by itself',
    end: (page: Page) => page.clock.runFor('31:00'),
  },
  {
    how: 'without reaching the server',
    end: async (page: Page) => {
      await page.route('**/api/**', (route) => route.abort());
      await page.clock.runFor('31:00');
      await page.unroute('**/api/**');
    },
  },
  {
    how: 'when a request finds the session idle',
    end: (page: Page) =>
      page
        .getByRole('link', { name: /^Abel / })
        .first()
        .click(),
  },
  {
    how: 'because the session was ended elsewhere',
    end: async (page: Page) => {
      await page.context().clearCookies();
      await page
        .getByRole('link', { name: /^Abel / })
        .first()
        .click();
    },
  },
]) {
  test(`after a page has hidden ${how}, the next user sees nothing of the last one`, async ({
    page,
    system,
  }) => {
    const first = await newUser(page, 'first', { role: 'records_officer' });
    const second = await newUser(page, 'second', { role: 'records_officer' });
    const { fatherName } = uniquePerson('Abel');
    await page.clock.install();
    await signIn(page, first);
    const registered = await page.request.post('/api/people', {
      data: {
        ...{ givenName: 'Abel', fatherName, grandfatherName: 'Bekele' },
        personal: { gender: 'male', birthDate: { date: '2000-09-12', precision: 'day' } },
        contact: { phones: ['0911 23 45 67'] },
      },
    });
    expect(registered.status()).toBe(201);
    await system.protectAccounts(true);
    await page.goto('/members');
    const person = page.getByRole('row', { name: new RegExp(fatherName) });
    await expect(person).toBeVisible();
    // A request that is still under way would find the session gone before the user does anything.
    await page.waitForLoadState('networkidle');

    await system.setClock('2026-12-20T09:31:00Z');
    await end(page);
    await expect(page.getByRole('heading', { name: 'Sign in' })).toBeVisible();
    await expect(page.getByText(fatherName)).toBeHidden();

    // Whatever the page still remembers would show while the server has not answered yet.
    let answer = () => {};
    const answered = new Promise<void>((resolve) => (answer = resolve));
    await page.route('**/api/people/search', async (route) => {
      await answered;
      await route.continue();
    });
    const asked = page.waitForRequest('**/api/people/search');
    await fillIn(page, second);
    if (page.url().endsWith('/login')) await page.waitForURL((url) => url.pathname !== '/login');
    if (!page.url().endsWith('/members')) {
      await (await openMenu(page)).getByRole('link', { name: 'Register of people' }).click();
    }
    await asked;
    await expect(page.getByRole('heading', { name: 'Register of people' })).toBeVisible();
    await expect(page.getByText(fatherName)).toBeHidden();

    answer();
    await expect(person).toBeVisible();
  });
}

test('when someone else signs in from another tab, this one forgets the user before', async ({
  page,
}) => {
  const first = await newUser(page, 'first', { role: 'records_officer' });
  const second = await newUser(page, 'second', { role: 'records_officer' });
  const { fatherName } = uniquePerson('Abel');
  await signIn(page, first);
  const registered = await page.request.post('/api/people', {
    data: {
      ...{ givenName: 'Abel', fatherName, grandfatherName: 'Bekele' },
      personal: { gender: 'male', birthDate: { date: '2000-09-12', precision: 'day' } },
      contact: { phones: ['0911 23 45 67'] },
    },
  });
  await page.goto(`/members/${(await registered.json()).id}/contact`);
  const phone = page.getByRole('link', { name: '+251911234567' });
  await expect(phone).toBeVisible();
  let answer = () => {};
  const answered = new Promise<void>((resolve) => (answer = resolve));
  await page.route('**/api/people/*', async (route) => {
    await answered;
    await route.continue();
  });

  // The two tabs share the cookie, so this ends the first user's part in this one.
  await page.request.post('/api/session', { data: second });
  await page.evaluate(() => window.dispatchEvent(new Event('visibilitychange')));

  await openMenu(page);
  await expect(page.getByRole('link', { name: `Your account, ${second.username}` })).toBeVisible();
  await expect(phone).toBeHidden();
  await expect(page.getByText(fatherName)).toBeHidden();
  answer();
  await expect(phone).toBeVisible();
});

test('a search is sent when the user asks, and never again by itself', async ({ page }) => {
  const officer = await newUser(page, 'officer', { role: 'records_officer' });
  await signIn(page, officer);
  await page.goto('/members/duplicates');
  await page.getByText('Compare two other people').click();
  const part = page.getByRole('group', { name: 'First person' });
  const changing: string[] = [];
  page.on('request', (request) => {
    if (request.method() !== 'GET') changing.push(new URL(request.url()).pathname);
  });
  await part.getByLabel('Find by name').fill('Nobody at all');
  await part.getByRole('button', { name: 'Search' }).click();
  await expect(part.getByText('Nobody with this name is on record.')).toBeVisible();
  expect(changing).toEqual(['/api/relatives/search']);

  // What a browser tells a page when its window is looked at again, and when the connection is
  // back. The list on the same page is read again each time, and the search is not: its request
  // would count as something that the user does, and keep an unattended page signed in.
  for (const events of [['visibilitychange'], ['offline', 'online']]) {
    // While the list is still being read, it is not asked for a second time.
    await page.waitForLoadState('networkidle');
    const readAgain = page.waitForResponse('**/api/duplicate-pairs');
    await page.evaluate((names) => {
      for (const name of names) window.dispatchEvent(new Event(name));
    }, events);
    await readAgain;
  }
  await page.waitForLoadState('networkidle');
  expect(changing).toEqual(['/api/relatives/search']);
});

test('a page that cannot reach the server hides itself all the same', async ({ page, system }) => {
  const eden = await newUser(page, 'eden');
  await system.protectAccounts(true);
  await page.clock.install();
  await signIn(page, eden);
  await expect(page.getByRole('heading', { name: /Welcome/ })).toBeVisible();

  await page.route('**/api/**', (route) => route.abort());
  await page.clock.runFor('31:00');

  // Signing in asks for the session once more. If that answer is slow, it counts for every check so
  // far, and the next one hides the page.
  await expect(async () => {
    await page.clock.runFor('00:10');
    await expect(page.getByRole('heading', { name: 'Sign in' })).toBeVisible({ timeout: 500 });
  }).toPass({ timeout: 10_000 });
});

test('a System Administrator unlocks a user and resets the password', async ({ page }) => {
  const fikir = await newUser(page, 'fikir');
  for (let count = 0; count < 5; count++) {
    await page.request.post('/api/session', { data: { ...fikir, password: 'forgotten' } });
  }
  await signIn(page);
  await page.goto('/admin/users');
  const row = page.getByRole('row', { name: new RegExp(fikir.username) });
  await expect(row).toContainText('Locked');
  await row.getByRole('link').click();
  await expect(page.getByRole('main')).toContainText('locked after too many failed attempts');
  await expectAccessible(page);

  await page.getByRole('button', { name: 'Unlock' }).click();
  await expect(page.getByRole('status')).toHaveText('The user is unlocked and can try again.');
  await expect(page.getByRole('main')).toContainText('This user can sign in.');

  await page.getByRole('button', { name: 'Reset the password' }).click();
  await expect(page.getByLabel('New password')).toHaveAccessibleDescription(
    /Use at least 12 characters/,
  );
  await page.getByLabel('New password').fill('a-better-passphrase');
  await page.getByRole('button', { name: 'Reset the password' }).click();
  await expect(page.getByRole('status')).toHaveText(
    'Password reset. The user must sign in with the new one.',
  );
  const again = await page.request.post('/api/session', {
    data: { ...fikir, password: 'a-better-passphrase' },
  });
  expect(again.status()).toBe(201);
});

test('a System Administrator who is locked has to ask another one', async ({ page }) => {
  const { id, ...liya } = await newUser(page, 'liya', {
    role: 'system_administrator',
    endsOn: '2026-12-31',
  });
  await signIn(page, liya);
  for (let count = 0; count < 5; count++) {
    await page.request.put('/api/password', {
      data: { currentPassword: 'guess', newPassword: 'a-better-passphrase' },
    });
  }

  await page.goto(`/admin/users/${id}`);

  await expect(page.getByRole('main')).toContainText('locked after too many failed attempts');
  await expect(page.getByRole('button', { name: 'Deactivate' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Unlock' })).toBeHidden();
});

test('a user changes their own password', async ({ page }) => {
  const genet = await newUser(page, 'genet');
  await signIn(page, genet);
  await page.goto('/account');

  await page.getByLabel('Present password').fill('guess');
  await page.getByLabel('New password').fill('a-better-passphrase');
  await page.getByRole('button', { name: 'Change the password' }).click();
  await expect(page.getByRole('alert')).toContainText('The password is wrong');
  await page.getByLabel('Present password').fill(PASSWORD);
  await page.getByRole('button', { name: 'Change the password' }).click();

  await expect(page.getByRole('status').first()).toHaveText(
    'Password changed. Your other sessions have ended.',
  );
  await expect(page.getByLabel('New password')).toHaveValue('');
  const old = await page.request.post('/api/session', { data: genet });
  expect(old.status()).toBe(401);
});
