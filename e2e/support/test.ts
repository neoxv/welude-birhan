import { type ChildProcess, fork } from 'node:child_process';
import { once } from 'node:events';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import AxeBuilder from '@axe-core/playwright';
import { test as base, expect, type Locator, type Page } from '@playwright/test';
import { preview } from 'vite';
import { ADMINISTRATOR } from './administrator.ts';

const repository = join(import.meta.dirname, '../..');

export { ADMINISTRATOR, type Locator, type Page };

/**
 * What the proxy of the real system lets a page do. The web server of the tests sends the same, so
 * every test also shows that the application keeps to it.
 */
export const contentSecurityPolicy = (() => {
  const proxy = readFileSync(join(repository, 'docker/proxy.Caddyfile'), 'utf8');
  const [, policy] = /^\s*default "(default-src [^"]+)"$/m.exec(proxy) ?? [];
  if (!policy) throw new Error('docker/proxy.Caddyfile has no Content-Security-Policy');
  return policy;
})();

export interface System {
  url: string;
  setClock: (now: string) => Promise<void>;
  /** Does what the real system does by itself once a day. */
  runDailyJobs: () => Promise<void>;
  /**
   * Turns on compulsory two-step sign-in and the end of idle sessions, which a test system starts
   * without. The next test of the worker needs them off again.
   */
  protectAccounts: (fully: boolean) => Promise<void>;
}

/**
 * Each worker has its own API, database and web server on free ports. Tests that run in the same
 * worker share them, so a test must not depend on the register being empty.
 */
export const test = base.extend<{ translated: void }, { system: System; ownSystem: string }>({
  /**
   * `test.use({ ownSystem: 'why' })` gives the tests of a file or a group a system that no other test
   * uses. For what cannot be put back, such as a month that is stored for Auditors: after that,
   * nothing about the attendance of its Sessions changes any more.
   */
  ownSystem: ['', { option: true, scope: 'worker' }],
  system: [
    // Naming the option here is enough: Playwright starts another worker for each value of it, and
    // so another system.
    // eslint-disable-next-line @typescript-eslint/no-unused-vars
    async ({ ownSystem: _ }, use) => {
      const api = fork(join(import.meta.dirname, 'serve.ts'), {
        execArgv: ['--import', 'tsx'],
        env: { ...process.env, TSX_TSCONFIG_PATH: join(repository, 'apps/api/tsconfig.json') },
      });
      const { url: apiUrl } = await answer<{ url: string }>(api);
      const web = await preview({
        root: join(repository, 'apps/web'),
        logLevel: 'error',
        preview: {
          ...{ host: 'localhost', port: 0, proxy: { '/api': apiUrl } },
          headers: { 'Content-Security-Policy': contentSecurityPolicy },
        },
      });
      await use({
        url: web.resolvedUrls!.local[0]!,
        setClock: async (now) => {
          api.send({ now });
          await answer(api);
        },
        runDailyJobs: async () => {
          api.send({ night: true });
          await answer(api);
        },
        protectAccounts: async (fully) => {
          api.send({ protectAccounts: fully });
          await answer(api);
        },
      });
      await web.close();
      api.disconnect();
      await once(api, 'exit');
    },
    { scope: 'worker', timeout: 60_000 },
  ],
  baseURL: ({ system }, use) => use(system.url),
  /**
   * Fails any test that comes across an error in the page, a text without a translation, or
   * something that the Content-Security-Policy of the proxy does not allow.
   */
  translated: [
    async ({ page, context }, use) => {
      const problems: string[] = [];
      page.on('pageerror', (error) => problems.push(error.message));
      page.on('console', (message) => {
        if (message.text().startsWith('Missing translation')) problems.push(message.text());
      });
      // Browsers word it differently, and not all of them tell the console of everything. This holds
      // for every page of the test, also for one that it opens itself.
      await context.addInitScript(() => {
        document.addEventListener('securitypolicyviolation', (event) => {
          const { violatedDirective, blockedURI, sourceFile } = event;
          console.error(`Not allowed by ${violatedDirective}: ${blockedURI} in ${sourceFile}`);
        });
      });
      context.on('console', (message) => {
        if (/^Not allowed by |Content[- ]Security[- ]Policy/.test(message.text())) {
          problems.push(message.text());
        }
      });
      await use();
      expect(problems).toEqual([]);
    },
    { auto: true },
  ],
});

async function answer<T>(api: ChildProcess): Promise<T> {
  const answered = new AbortController();
  const failed = once(api, 'exit', { signal: answered.signal }).then(() => {
    throw new Error('The test system stopped. Its output says why.');
  });
  try {
    const [message] = (await Promise.race([once(api, 'message'), failed])) as [T];
    return message;
  } finally {
    failed.catch(() => {});
    answered.abort();
  }
}

export async function signIn(page: Page, credentials = ADMINISTRATOR): Promise<void> {
  await page.goto('/');
  await page.getByLabel('Username').fill(credentials.username);
  await page.getByLabel('Password').fill(credentials.password);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page).not.toHaveURL(/\/login$/);
}

/** The menu that a computer always shows. On a phone it has to be opened first. */
export async function openMenu(page: Page): Promise<Locator> {
  const menu = page.getByRole('navigation', { name: 'Menu' });
  const button = page.getByRole('button', { name: 'Menu' });
  // The address changes a moment before the page is drawn, and isVisible() does not wait.
  await expect(button.or(menu).first()).toBeVisible();
  if (!(await menu.isVisible())) await button.click();
  return menu;
}

/** What breaks the WCAG 2.1 AA rules that a program can judge, on the page as it is now. */
export async function accessProblemsOn(page: Page): Promise<string[]> {
  const { violations } = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
    .analyze();
  return violations.map(({ id, nodes }) => `${id}: ${nodes[0]?.html}`);
}

export async function expectAccessible(page: Page): Promise<void> {
  expect(await accessProblemsOn(page)).toEqual([]);
}

export { expect };

/** A name no other test uses, because the tests of a worker share one system. */
export const uniqueName = (name: string) => `${name}-${crypto.randomUUID().slice(0, 8)}`;
