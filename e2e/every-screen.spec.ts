import type { Role } from '@wbssms/shared/identity';
import { makeSchool, type School } from './support/school.ts';
import {
  englishOn,
  keyboardProblemsOn,
  routesOfTheApplication,
  sidewaysOn,
} from './support/screens.ts';
import { accessProblemsOn, expect, type Page, signIn, test as base } from './support/test.ts';

/**
 * Opens every screen in both languages, and checks what a program can judge about it. A new route or
 * a new tab of the profile fails until it is listed here.
 */
interface Screen {
  /** As the feature has it. */
  route: string;
  /** The address, if it is another one. */
  at?: (school: School) => string;
}

const profile = (tab: string, at: 'child' | 'adult' = 'child') => ({
  route: `/members/:id/${tab}`,
  at: (school: School) => `/members/${school[at]}/${tab}`,
});

/** Each screen as a role that sees as much there as anyone. */
const screens: Record<Exclude<Role, 'section_head'>, Screen[]> = {
  system_administrator: [
    { route: '/' },
    { route: '/account' },
    { route: '/admin/users' },
    { route: '/admin/users/new' },
    { route: '/admin/users/:id', at: ({ user }) => `/admin/users/${user}` },
    { route: '/admin/organization' },
    { route: '/admin/sections' },
    { route: '/admin/number-format' },
    { route: '/admin/lists' },
    { route: '/admin/settings' },
    { route: '/admin/setting-history' },
    { route: 'not found', at: () => '/nowhere' },
  ],
  records_officer: [
    { route: '/members' },
    { route: '/members/new' },
    { route: '/members/import' },
    { route: '/members/import/:id', at: ({ batch }) => `/members/import/${batch}` },
    { route: '/members/duplicates' },
    {
      route: '/members/duplicates',
      at: ({ child, adult }) => `/members/duplicates?one=${child}&other=${adult}`,
    },
    { route: '/follow-up' },
    { route: '/follow-up/:list', at: () => '/follow-up/turned-18' },
    { route: '/follow-up/:list', at: () => '/follow-up/birth-dates' },
    { route: '/follow-up/:list', at: () => '/follow-up/ages' },
    { route: '/follow-up/:list', at: () => '/follow-up/guardians' },
    { route: '/cards' },
  ],
  hr_officer: [
    { route: '/members/:id/:tab?', at: ({ child }) => `/members/${child}` },
    ...['overview', 'contact', 'family', 'work', 'membership', 'attendance', 'card'].map((tab) =>
      profile(tab),
    ),
    ...['spiritual', 'history'].map((tab) => profile(tab)),
    { route: '/follow-up/:list', at: () => '/follow-up/probations' },
    { route: '/attendance/programs' },
    { route: '/attendance/sessions/:id', at: (school) => session(school.closedSession) },
    { route: '/reports' },
    { route: '/reports/members' },
    { route: '/reports/attendance' },
  ],
  hr_head: [
    profile('membership', 'adult'),
    { route: '/follow-up/:list', at: () => '/follow-up/sections' },
    { route: '/follow-up/:list', at: () => '/follow-up/old-dates' },
  ],
  attendance_operator: [
    { route: '/attendance/sessions' },
    { route: '/attendance/sessions/new' },
    { route: '/attendance/sessions/:id', at: (school) => session(school.openSession) },
    {
      route: '/attendance/sessions/:id/scan',
      at: (school) => `${session(school.openSession)}/scan`,
    },
    { route: 'no access', at: () => '/members' },
  ],
  auditor: [
    { route: '/audit' },
    { route: '/reports/school' },
    { route: '/reports/school-attendance' },
  ],
};
const session = (id: string) => `/attendance/sessions/${id}`;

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

/** Opens an address and waits until everything that belongs there has come. */
async function open(page: Page, address: string, language: 'en' | 'am'): Promise<void> {
  await page.goto(address, { waitUntil: 'networkidle' });
  await expect(page.locator('html')).toHaveAttribute('lang', language);
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
}

test('every route of the application is among the screens', () => {
  const listed = Object.values(screens)
    .flat()
    .map(({ route }) => route);
  const missing = routesOfTheApplication().filter((route) => !listed.includes(route));
  // The page for signing in has a test of its own below.
  expect(missing).toEqual(['/login']);
});

for (const language of ['en', 'am'] as const) {
  for (const [role, wanted] of Object.entries(screens)) {
    test(`screens of the role ${role} in ${language}`, async ({
      page,
      school,
      isMobile,
      system,
    }) => {
      test.setTimeout(180_000);
      await system.setClock('2026-12-20T07:30:00Z');
      await signIn(page, school.users[role as Role]);
      await page.request.patch('/api/preferences', { data: { language } });
      for (const { route, at } of wanted) {
        const address = at?.(school) ?? route;
        await test.step(address, () => check(page, address, language, isMobile));
      }
    });
  }

  test(`the page for signing in, in ${language}`, async ({ page, isMobile }) => {
    await page.addInitScript((chosen) => localStorage.setItem('language', chosen), language);
    await check(page, '/login', language, isMobile);
  });
}

async function check(page: Page, address: string, language: 'en' | 'am', isMobile: boolean) {
  await open(page, address, language);
  expect.soft(await accessProblemsOn(page), address).toEqual([]);
  if (language === 'am') expect.soft(await englishOn(page), address).toEqual([]);
  expect.soft(await sidewaysOn(page), `${address} is too wide`).toBeLessThanOrEqual(0);
  // Nobody uses the Tab key on a phone, or zooms the page as on a computer.
  if (isMobile) return;
  expect.soft(await keyboardProblemsOn(page), address).toEqual([]);
  const size = page.viewportSize()!;
  // 1280 pixels at 200 % and at 400 % leave this much room.
  for (const [zoom, width, height] of [
    ['200 %', 640, 360],
    ['400 %', 320, 256],
  ] as const) {
    await page.setViewportSize({ width, height });
    expect.soft(await sidewaysOn(page), `${address} at ${zoom} is too wide`).toBeLessThanOrEqual(0);
    expect.soft(await accessProblemsOn(page), `${address} at ${zoom}`).toEqual([]);
  }
  await page.setViewportSize(size);
}
