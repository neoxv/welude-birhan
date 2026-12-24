import { rm } from 'node:fs/promises';
import { chromium } from '@playwright/test';
import { fullName } from '@wbssms/shared/people';
import { type Picture, pictureOfCard } from '../apps/api/test/support/read-cards.ts';
import amharicPreferences from '../packages/shared/locales/am/preferences.json' with { type: 'json' };
import amharic from '../packages/shared/locales/am/attendance.json' with { type: 'json' };
import { film, heard, hold, installCamera, pictureOfCode } from './support/camera.ts';
import { uniquePerson } from './support/people.ts';
import { expect, expectAccessible, openMenu, type Page, test, uniqueName } from './support/test.ts';
import { signInAs, signInAsHrHead } from './support/users.ts';

/** The scanner page, with real cards in front of a camera. */

const TEN = '2016-10-01';

interface Owner {
  id: string;
  name: string;
  card: Picture;
}

/** Someone in the register and what a camera sees of their printed card, asked for with requests. */
async function withCard(page: Page, givenName: string, birthDate = '2000-09-12'): Promise<Owner> {
  const names = uniquePerson(givenName);
  const registered = await page.request.post('/api/people', {
    data: {
      ...names,
      personal: { gender: 'female', birthDate: { date: birthDate, precision: 'day' } },
      contact: { phones: ['0911 23 45 67'] },
      // Someone under 18 needs a guardian.
      ...(birthDate === TEN && {
        family: {
          guardian: {
            relative: { kind: 'new', ...uniquePerson('Sara'), phones: ['0933 00 00 01'] },
          },
        },
      }),
    },
  });
  expect(registered.status()).toBe(201);
  const { id } = await registered.json();
  return { id, name: fullName(names), card: await printed(page, id) };
}

async function printed(page: Page, personId: string): Promise<Picture> {
  const sheet = await page.request.post('/api/cards/print', { data: { personIds: [personId] } });
  expect(sheet.status()).toBe(200);
  return pictureOfCard(await sheet.body());
}

/** An open Session of an open Program today at 09:00, or of the Program of one Section. */
async function openSession(page: Page, sectionId?: string) {
  const program = uniqueName('Liturgy');
  const created = await page.request.post('/api/attendance/programs', {
    data: { name: program, sectionIds: sectionId ? [sectionId] : null },
  });
  const sessions = await page.request.post('/api/attendance/sessions', {
    data: {
      programId: (await created.json()).id,
      date: '2026-12-20',
      time: '09:00',
      location: 'Main hall',
    },
  });
  const { id } = (await sessions.json()).items[0];
  expect((await page.request.post(`/api/attendance/sessions/${id}/open`)).status()).toBe(200);
  return { id, program };
}

const startScanning = async (page: Page, sessionId: string) => {
  await page.goto(`/attendance/sessions/${sessionId}/scan`);
  await page.getByRole('button', { name: 'Start scanning' }).click();
  await expect(page.getByText('Show a card.')).toBeVisible();
};

/** The result that is on the page now, as it is read out. */
const resultOn = (page: Page) => page.locator('[aria-live=assertive]');

/** Takes the card away for long enough that it counts as shown again. */
async function takeAway(page: Page) {
  await hold(page);
  await page.waitForTimeout(1_800);
}

/** The last scans, the newest first. */
const lastScans = (page: Page) =>
  page.getByRole('region', { name: 'Last scans' }).getByRole('listitem');

/** How many scans the page has sent. */
function countScans(page: Page) {
  const sent: string[] = [];
  page.on('request', (request) => {
    if (request.url().endsWith('/scans')) sent.push(request.postData()!);
  });
  return sent;
}

test.beforeEach(({ system }) => system.setClock('2026-12-20T05:50:00Z'));

test('a phone with a camera scans a printed card once each time it is shown', async ({
  page,
  system,
  browserName,
}, testInfo) => {
  test.skip(browserName !== 'chromium', 'Only Chromium can make a camera from a file');
  await signInAs(page, 'hr_officer');
  const hana = await withCard(page, 'Hana');
  const { id, program } = await openSession(page);
  const video = testInfo.outputPath('cards.y4m');
  await film(video, [{ seconds: 3 }, { picture: hana.card, seconds: 3 }]);

  const browser = await chromium.launch({
    args: [
      '--use-fake-device-for-media-stream',
      '--use-fake-ui-for-media-stream',
      `--use-file-for-fake-video-capture=${video}`,
    ],
  });
  try {
    const { viewport, userAgent, isMobile, hasTouch } = testInfo.project.use;
    const context = await browser.newContext({
      baseURL: system.url,
      ...{ viewport: viewport ?? null, userAgent: userAgent!, locale: 'en-GB' },
      ...{ isMobile: !!isMobile, hasTouch: !!hasTouch },
    });
    const phone = await context.newPage();
    const [errors, elsewhere] = [[] as string[], [] as string[]];
    phone.on('pageerror', (error) => errors.push(error.message));
    phone.on('request', (request) => {
      if (!/^(data|blob):/.test(request.url()) && !request.url().startsWith(system.url)) {
        elsewhere.push(request.url());
      }
    });
    const sent = countScans(phone);
    await signInAs(phone, 'attendance_operator');
    await phone.goto(`/attendance/sessions/${id}`);
    await phone.getByRole('link', { name: 'Scan cards' }).click();
    await expect(phone.getByRole('heading', { name: program })).toBeVisible();
    await phone.getByRole('button', { name: 'Start scanning' }).click();

    const result = resultOn(phone);
    await expect(result).toContainText('Present, 08:50', { timeout: 15_000 });
    await expect(result).toContainText(hana.name);
    await expect(phone.getByRole('definition').first()).toHaveText('1');
    expect(sent).toHaveLength(1);

    // The camera goes on seeing the card for some seconds. Then it is shown again.
    await system.setClock('2026-12-20T06:00:00Z');
    await expect(result).toContainText('Already recorded at 08:50', { timeout: 15_000 });
    await expect(result).toContainText('Not counted again');
    await expect(phone.getByRole('definition').first()).toHaveText('1');
    expect(sent).toHaveLength(2);
    // The decoder is ours, and neither pictures nor codes go anywhere else.
    expect(elsewhere).toEqual([]);
    expect(errors).toEqual([]);
  } finally {
    await browser.close();
    await rm(video);
  }
});

test('each result has words, a look and a sound of its own', async ({ page }) => {
  test.slow();
  await installCamera(page);
  await signInAs(page, 'hr_officer');
  const [present, cancelled, suspended, terminated] = [
    await withCard(page, 'Hana'),
    await withCard(page, 'Marta'),
    await withCard(page, 'Abel', TEN),
    await withCard(page, 'Dawit'),
  ];
  const { code } = await (await page.request.get(`/api/people/${cancelled.id}/card`)).json();
  await page.request.post(`/api/people/${cancelled.id}/card/cancel`, { data: { codeId: code.id } });
  const { id } = await openSession(page);
  await decide(page, suspended.id, terminated.id);
  await page.context().clearCookies();
  await signInAs(page, 'attendance_operator');
  await startScanning(page, id);
  await expectAccessible(page);
  const result = resultOn(page);
  const sounds = new Set<string>();
  const looks = new Set<string>();

  for (const { card, says, isRepeat = false } of [
    { card: present.card, says: ['Present, 08:50', present.name] },
    {
      card: present.card,
      says: ['Already recorded at 08:50', present.name, 'Not counted again'],
      isRepeat: true,
    },
    {
      card: cancelled.card,
      says: ['Not checked in', cancelled.name, 'This card has been cancelled'],
    },
    {
      card: suspended.card,
      says: ['Present, 08:50', suspended.name, 'This Member is Suspended.'],
    },
    {
      card: terminated.card,
      says: ['Not checked in', terminated.name, 'The Membership is Terminated.'],
    },
    {
      card: pictureOfCode('https://example.org/menu'),
      says: ['Not checked in', 'This is not a Member Card'],
    },
  ]) {
    if (isRepeat) await takeAway(page);
    await hold(page, card);
    for (const words of says) await expect(result).toContainText(words);
    await expectAccessible(page);
    sounds.add((await heard(page)).join());
    looks.add(
      await result
        .locator('strong')
        .evaluate((title) => getComputedStyle(title.parentElement!).borderColor),
    );
  }

  // Checked in, repeat, refused, and checked in with a notice.
  expect(sounds.size).toBe(4);
  expect(looks.size).toBe(3);
  await expect(page.getByRole('definition')).toHaveText(['2', '0']);
});

/** Records that one Member is Suspended and another Terminated from today, as an HR Head. */
async function decide(page: Page, suspended: string, terminated: string) {
  const temporary = { type: 'temporary', basis: 'first_semester', completionVerified: true };
  for (const [id, form] of [
    [suspended, { type: 'child' }],
    [terminated, temporary],
  ] as const) {
    const filed = await page.request.post(`/api/people/${id}/forms`, { data: form });
    expect(filed.ok()).toBe(true);
  }
  await page.context().clearCookies();
  await signInAsHrHead(page);
  const { lists } = await (await page.request.get('/api/lists')).json();
  const reason = lists.termination_reasons.find(
    (item: { code: string }) => item.code === 'absence',
  );
  const today = { kind: 'status', startsOn: '2026-12-20', decisionReference: 'MC/31/2019' };
  for (const [id, decision] of [
    [
      suspended,
      { ...today, status: 'suspended', endsOn: '2027-01-08', reason: 'After two warnings' },
    ],
    [terminated, { ...today, status: 'terminated', terminationReasonId: reason.id }],
  ] as const) {
    const decided = await page.request.post(`/api/people/${id}/decisions`, { data: decision });
    expect([decided.status(), await decided.text()]).toEqual([204, '']);
  }
}

test('nothing is called a success that the server has not confirmed', async ({ page }) => {
  test.slow();
  await installCamera(page);
  await signInAs(page, 'hr_officer');
  const [hana, abel] = [await withCard(page, 'Hana'), await withCard(page, 'Abel')];
  const { id } = await openSession(page);
  await startScanning(page, id);
  const result = resultOn(page);
  const scans = '**/scans';
  const isFailure = async (reason: string) => {
    // First the sound, because the words may still be those of the last failure.
    await expect
      .poll(() => page.evaluate(() => window.stage.heard), { timeout: 15_000 })
      .toEqual([196, 147, 147]);
    await heard(page);
    await expect(result).toContainText('Not confirmed');
    await expect(result).toContainText(reason);
    await expect(result).toContainText('Take the card away and show it again.');
    await expect(result).not.toContainText(/Present|Late|recorded/);
  };
  await heard(page);

  // No connection at all.
  await page.context().setOffline(true);
  await hold(page, hana.card);
  await isFailure('The system cannot be reached.');
  await expect(page.getByText('No connection')).toBeVisible();
  await expectAccessible(page);
  await page.context().setOffline(false);
  await expect(page.getByText('Connected')).toBeVisible({ timeout: 15_000 });

  for (const [answer, reason] of [
    // The server fails, the proxy finds no server, and a hotspot answers in place of both.
    [{ status: 500, json: { code: 'app.unexpected', message: '' } }, 'Something went wrong'],
    [{ status: 502, body: '' }, 'The system cannot be reached.'],
    [
      { status: 200, contentType: 'text/html', body: '<p>Welcome' },
      'The system cannot be reached.',
    ],
    [{ status: 200, json: { outcome: 'fine' } }, 'Something went wrong'],
  ] as const) {
    await page.route(scans, (route) => route.fulfill(answer), { times: 1 });
    await takeAway(page);
    await hold(page, hana.card);
    await isFailure(reason);
  }

  // The server records the scan, but the answer does not come. The next one tells the truth.
  await page.route(
    scans,
    async (route) => {
      await route.fetch();
      await new Promise((resolve) => setTimeout(resolve, 9_000));
      await route.abort().catch(() => {});
    },
    { times: 1 },
  );
  await takeAway(page);
  await hold(page, hana.card);
  await expect(page.getByText('Checking…')).toBeVisible();
  await expect(result).toBeEmpty();
  await isFailure('The system cannot be reached.');
  await takeAway(page);
  await hold(page, hana.card);
  await expect(result).toContainText('Already recorded at 08:50');

  // While one answer is slow, the next person holds up a card.
  await page.unroute(scans);
  let answerNow = () => {};
  const isTime = new Promise<void>((resolve) => (answerNow = resolve));
  await page.route(scans, async (route) => (await isTime, route.continue()), { times: 1 });
  const sent = countScans(page);
  await takeAway(page);
  await hold(page, hana.card);
  await expect(page.getByText('Checking…')).toBeVisible();
  await hold(page, abel.card);
  await page.waitForTimeout(1_000);
  expect(sent).toHaveLength(1);
  await page.evaluate(() => {
    const seen: string[] = [];
    Object.assign(window, { seen });
    const results = document.querySelector('[aria-live=assertive]')!;
    new MutationObserver(() => {
      if (results.textContent) seen.push(results.textContent);
    }).observe(results, { childList: true, subtree: true });
  });
  answerNow();
  await expect(result).toContainText(abel.name);
  await expect(result).toContainText('Present, 08:50');
  const seen = await page.evaluate(() => (window as unknown as { seen: string[] }).seen);
  expect(seen).toHaveLength(2);
  expect(seen[0]).toContain(hana.name);
  expect(seen[1]).toContain(abel.name);
});

test('a result goes when its card does, and stays in the list of the last scans', async ({
  page,
}) => {
  test.slow();
  await installCamera(page);
  await signInAs(page, 'hr_officer');
  const [hana, abel] = [await withCard(page, 'Hana'), await withCard(page, 'Abel')];
  const { id } = await openSession(page);
  await page.setViewportSize({ width: 360, height: 640 });
  await startScanning(page, id);
  const result = resultOn(page);
  const ready = page.getByText('Show a card.');
  const sent = countScans(page);
  const picture = await page.locator('video').boundingBox();
  await expect(lastScans(page)).toHaveCount(0);

  // It stays for as long as the card is held up, and then for long enough to be read.
  await hold(page, hana.card);
  await expect(result).toContainText(hana.name);
  await page.waitForTimeout(6_000);
  await expect(result).toContainText(hana.name);
  await hold(page);
  await page.waitForTimeout(2_500);
  await expect(result).toContainText(hana.name);
  await expect(result).toBeEmpty({ timeout: 3_500 });
  await expect(ready).toBeVisible();
  await expect(lastScans(page)).toHaveText([/^\d\d:\d\d.*Present$/]);
  await expect(lastScans(page)).toContainText([hana.name]);
  await expectAccessible(page);

  // The next person does not wait for that.
  await hold(page, hana.card);
  await expect(result).toContainText('Already recorded at 08:50');
  await hold(page, abel.card);
  await expect(result).toContainText(abel.name, { timeout: 2_000 });
  await hold(page, pictureOfCode('https://example.org/menu'));
  await expect(result).toContainText('This is not a Member Card');
  expect(await page.locator('video').boundingBox()).toEqual(picture);
  expect(sent).toHaveLength(4);
  await hold(page);
  await expect(result).toBeEmpty({ timeout: 6_000 });
  await expect(lastScans(page)).toContainText(['Not a Member Card', abel.name, hana.name]);
  await expect(lastScans(page).last()).toContainText('Already recorded');
  // A smaller picture would cut off the codes.
  expect(await page.locator('video').boundingBox()).toEqual(picture);

  // Something like a code that cannot be read is not taken for the card before it.
  await hold(page, abel.card);
  await expect(result).toContainText('Already recorded at 08:50');
  await hold(page, damaged(pictureOfCode('A'.repeat(26))));
  await expect(page.getByText('This code cannot be read.')).toBeVisible({ timeout: 4_000 });
  await expect(result).toBeEmpty({ timeout: 1_000 });
  await expectAccessible(page);
  expect(sent).toHaveLength(5);

  await hold(page);
  await expect(ready).toBeVisible();
  await expect(page.getByText('Is a card not read?')).toBeVisible({ timeout: 20_000 });
  await expect(lastScans(page).first()).toContainText(abel.name);
  expect(await page.locator('video').boundingBox()).toEqual(picture);
  await hold(page, hana.card);
  await expect(result).toContainText(hana.name);
  await expect(page.getByText('Is a card not read?')).toBeHidden();

  // Without a connection, the page may no longer be right about anything.
  await page.context().setOffline(true);
  await expect(result).toBeEmpty({ timeout: 1_000 });
  await expect(page.getByText('No connection')).toBeVisible({ timeout: 1_000 });
  await expect(lastScans(page).first()).toContainText(hana.name);
  await page.context().setOffline(false);
});

/** The code with its middle painted over, which leaves the corners that a decoder looks for. */
function damaged({ data, width, height }: Picture): Picture {
  const picture = new Uint8ClampedArray(data);
  for (let y = Math.floor(height * 0.4); y < height * 0.65; y += 1) {
    const start = (y * width + Math.floor(width * 0.35)) * 4;
    picture.fill(0, start, start + Math.floor(width * 0.4) * 4);
  }
  return { data: picture, width, height };
}

test('a result can be seen even if the next card is there before the answer', async ({
  page,
  browserName,
}) => {
  test.skip(browserName !== 'chromium', 'Only Chromium can be slowed down like a phone');
  await installCamera(page);
  await signInAs(page, 'hr_officer');
  const [hana, abel] = [await withCard(page, 'Hana'), await withCard(page, 'Abel')];
  const { id } = await openSession(page);
  await startScanning(page, id);
  // A slow phone draws less often than the camera is asked what it sees.
  const phone = await page.context().newCDPSession(page);
  await phone.send('Emulation.setCPUThrottlingRate', { rate: 6 });
  let answerNow = () => {};
  const isTime = new Promise<void>((resolve) => (answerNow = resolve));
  await page.route('**/scans', async (route) => (await isTime, route.continue()), { times: 1 });
  // Whatever was drawn, and when. It stays on the screen until something else is drawn.
  await page.evaluate(() => {
    const drawn: { text: string; at: number }[] = [];
    Object.assign(window, { drawn });
    const look = () => {
      const text = document.querySelector('[aria-live=assertive]')?.textContent ?? '';
      if (text !== drawn.at(-1)?.text) drawn.push({ text, at: performance.now() });
      requestAnimationFrame(look);
    };
    requestAnimationFrame(look);
  });

  await hold(page, hana.card);
  await expect(page.getByText('Checking…')).toBeVisible();
  await hold(page, abel.card);
  await page.waitForTimeout(500);
  answerNow();
  const readDrawn = () =>
    page.evaluate(() => (window as unknown as { drawn: { text: string; at: number }[] }).drawn);
  // The page can say it before it is drawn.
  await expect.poll(async () => (await readDrawn()).at(-1)?.text).toContain(abel.name);

  const drawn = await readDrawn();
  const shown = drawn.findIndex(({ text }) => text.includes(hana.name));
  expect(drawn[shown]?.text).toContain('Present, 08:50');
  // Her department may be added a moment later, so it is her name that has to go.
  const gone = drawn.findIndex(({ text }, place) => place > shown && !text.includes(hana.name));
  // Long enough to see the colour and a name.
  expect(drawn[gone]!.at - drawn[shown]!.at).toBeGreaterThan(700);
});

test('a connection that drops just as a scan begins does not stop the scanner', async ({
  page,
}) => {
  await installCamera(page);
  await signInAs(page, 'hr_officer');
  const [hana, abel] = [await withCard(page, 'Hana'), await withCard(page, 'Abel')];
  const { id } = await openSession(page);
  await startScanning(page, id);
  const result = resultOn(page);
  await hold(page, hana.card);
  await expect(result).toContainText(hana.name);

  // The browser says so in the same moment in which the next scan is sent, which still gets through.
  await page.evaluate(() => {
    const send = window.fetch;
    window.fetch = (input, init) => {
      if (!new Request(input, init).url.endsWith('/scans')) return send(input, init);
      window.fetch = send;
      window.dispatchEvent(new Event('offline'));
      return send(input, init);
    };
  });
  await hold(page, abel.card);
  await expect(result).toContainText(abel.name);

  await page.evaluate(() => window.dispatchEvent(new Event('online')));
  await takeAway(page);
  await hold(page, hana.card);
  await expect(result).toContainText(hana.name);
  await expect(result).toContainText('Already recorded');
});

test('the old card of someone who is recorded already says so', async ({ page }) => {
  await installCamera(page);
  await signInAs(page, 'hr_officer');
  const hana = await withCard(page, 'Hana');
  const { id } = await openSession(page);
  await startScanning(page, id);
  const result = resultOn(page);
  await hold(page, hana.card);
  await expect(result).toContainText('Present, 08:50');
  const { code } = await (await page.request.get(`/api/people/${hana.id}/card`)).json();
  await page.request.post(`/api/people/${hana.id}/card/cancel`, { data: { codeId: code.id } });
  await heard(page);

  await takeAway(page);
  await hold(page, hana.card);

  await expect(result).toContainText('Already recorded at 08:50');
  await expect(result).toContainText(hana.name);
  await expect(result).toContainText('This card is no longer valid.');
  await expect(result).not.toContainText('Not checked in');
  expect(await heard(page)).toEqual([660, 660]);
  await expectAccessible(page);
  await expect(page.getByRole('definition')).toHaveText(['1', '0']);
});

test('a session that ended by idling shows the sign-in page, and nobody is checked in', async ({
  page,
  system,
}) => {
  await installCamera(page);
  await signInAs(page, 'hr_officer');
  const { card } = await withCard(page, 'Hana');
  const { id } = await openSession(page);
  await system.protectAccounts(true);
  try {
    await startScanning(page, id);
    // Only the scan itself can find out.
    await page.route(`**/attendance/sessions/${id}`, (route) => route.abort());
    await system.setClock('2026-12-20T08:00:00Z');
    const answered = page.waitForResponse('**/scans');
    await hold(page, card);

    expect((await answered).status()).toBe(401);
    await expect(page).toHaveURL(/\/login$/);
    await expect(page.getByLabel('Username')).toBeVisible();
    await expect(page.getByText(/Present|Late/)).toHaveCount(0);
    // The camera is off as soon as the page is gone.
    expect(await page.evaluate(() => window.stage.isFilming())).toBe(false);
  } finally {
    await system.protectAccounts(false);
  }
  await signInAs(page, 'hr_officer');
  const { late, present } = await (await page.request.get(`/api/attendance/sessions/${id}`)).json();
  expect([present, late]).toEqual([0, 0]);
});

test('a Section Head is not told whose card of another Section it is', async ({ page }) => {
  await installCamera(page);
  await signInAs(page, 'hr_officer');
  const youth = await withCard(page, 'Yonas', '2007-09-12');
  const { items } = await (await page.request.get('/api/sections')).json();
  const children = items.find(({ name }: { name: string }) => name === 'Children').id;
  const { id } = await openSession(page, children);
  await page.context().clearCookies();
  await signInAs(page, 'section_head', 'Children');
  await startScanning(page, id);

  await hold(page, youth.card);

  const result = resultOn(page);
  await expect(result).toContainText('Not checked in');
  await expect(result).toContainText('The card may be from another Section.');
  await expect(page.getByRole('main')).not.toContainText(youth.name.split(' ')[1]!);
});

test('several cards at once are not scanned, and checking in by name is one tap away', async ({
  page,
}) => {
  await installCamera(page, { hasLight: true });
  await signInAs(page, 'hr_officer');
  const hana = await withCard(page, 'Hana');
  const { id } = await openSession(page);
  await page.setViewportSize({ width: 360, height: 640 });
  await startScanning(page, id);
  const sent = countScans(page);

  await hold(page, pictureOfCode('one', 5), pictureOfCode('two', 5));
  await expect(page.getByText('Several codes are in sight.')).toBeVisible();
  await page.waitForTimeout(500);
  expect(sent).toEqual([]);
  await expectAccessible(page);

  // In reach of a thumb: at the bottom of a small screen, without scrolling.
  const byName = page.getByRole('button', { name: 'Check in by name' });
  const place = (await byName.boundingBox())!;
  expect(place.y).toBeGreaterThan(640 * 0.8);
  expect(place.y + place.height).toBeLessThanOrEqual(640);
  expect(place.height).toBeGreaterThanOrEqual(44);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(360);

  const light = page.getByRole('button', { name: 'Light' });
  await light.click();
  await expect(light).toHaveAttribute('aria-pressed', 'true');
  expect(await page.evaluate(() => window.stage.light)).toBe(true);

  await hold(page);
  await byName.click();
  await page.getByLabel('Name', { exact: true }).fill(hana.name.split(' ')[1]!);
  expect(await page.evaluate(() => window.stage.isFilming())).toBe(false);
  await page.getByRole('button', { name: 'Search' }).click();
  await page.getByRole('button', { name: hana.name }).click();
  // Without a connection this fails at once too, and is not made up for later.
  await page.context().setOffline(true);
  await page.getByRole('button', { name: 'Forgot the card' }).click();
  await expect(page.getByRole('alert')).toContainText('The system cannot be reached.');
  await page.context().setOffline(false);
  await expect(page.getByText('Connected')).toBeVisible({ timeout: 15_000 });
  await expect(page.getByRole('definition').first()).toHaveText('0');
  await page.getByRole('button', { name: 'Forgot the card' }).click();
  await expect(page.getByText(`${hana.name}: Present`)).toBeVisible();
  await expectAccessible(page);

  await page.getByRole('button', { name: 'Back to scanning' }).click();
  await hold(page, hana.card);
  await expect(resultOn(page)).toContainText('Already recorded at 08:50');
  await page.getByRole('link', { name: 'The Session' }).click();
  await expect(page.getByRole('table', { name: 'Here', exact: true })).toContainText(hana.name);
  expect(await page.evaluate(() => window.stage.isFilming())).toBe(false);
});

test('a camera that is refused, missing or busy is explained, and can be tried again', async ({
  page,
}) => {
  await installCamera(page);
  await signInAs(page, 'hr_officer');
  const { id } = await openSession(page);
  await page.goto(`/attendance/sessions/${id}/scan`);
  const fail = (problem?: string) =>
    page.evaluate((name) => {
      if (name) window.stage.problem = name;
      else delete window.stage.problem;
    }, problem);
  let button = 'Start scanning';

  for (const [problem, words] of [
    ['NotAllowedError', 'This page may not use the camera.'],
    ['NotFoundError', 'This device has no camera'],
    ['NotReadableError', 'The camera is not available.'],
  ] as const) {
    await fail(problem);
    await page.getByRole('button', { name: button }).click();
    await expect(page.getByRole('alert')).toContainText(words);
    await expect(page.getByRole('button', { name: 'Check in by name' })).toBeVisible();
    await expectAccessible(page);
    button = 'Try again';
  }
  await fail();
  await page.route('**/*.wasm', (route) => route.abort());
  await page.getByRole('button', { name: button }).click();
  await expect(page.getByRole('alert')).toContainText('The scanner could not be loaded.');
  await page.unroute('**/*.wasm');
  await page.getByRole('button', { name: button }).click();
  // This loads the page again.
  await page.getByRole('button', { name: 'Start scanning' }).click();
  await expect(page.getByText('Show a card.')).toBeVisible();
  await expect(page.getByRole('alert')).toHaveCount(0);
  await expect.poll(() => page.evaluate(() => window.stage.isFilming())).toBe(true);
});

test('the scanner stops when the Session does, and speaks Amharic', async ({ page, system }) => {
  await installCamera(page);
  await signInAs(page, 'hr_officer');
  const { name, card } = await withCard(page, 'Hana');
  const { id } = await openSession(page);
  await page.goto('/');
  await openMenu(page);
  await page.getByRole('radio', { name: amharicPreferences.languageName }).click();
  await expect(page.locator('html')).toHaveAttribute('lang', 'am');
  await page.goto(`/attendance/sessions/${id}/scan`);
  await page.getByRole('button', { name: amharic.scanner.start }).click();
  const result = resultOn(page);

  await hold(page, card);
  await expect(result).toContainText(amharic.statuses.present);
  await expect(result).toContainText(name);
  await expectAccessible(page);

  await takeAway(page);
  await system.setClock('2026-12-20T18:00:01Z');
  await hold(page, card);
  await expect(result).toContainText(amharic.errors.too_late);
  await expect(page.getByText(amharic.scanner.notTaking)).toBeVisible();
  await expect(result).not.toContainText(name);
  expect(await page.evaluate(() => window.stage.isFilming())).toBe(false);
});
