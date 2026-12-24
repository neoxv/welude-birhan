import { defineConfig, devices } from '@playwright/test';

/** An installed browser instead of Playwright's Chromium, such as `chrome` or `msedge`. */
const channel = process.env.CHANNEL ? { channel: process.env.CHANNEL } : {};

export default defineConfig({
  testDir: 'e2e',
  globalSetup: './apps/api/test/support/global-setup.ts',
  fullyParallel: true,
  workers: Math.max(1, Math.floor(Number(process.env.TEST_WORKERS ?? 4) / 2)),
  forbidOnly: !!process.env.CI,
  reporter: process.env.CI ? [['list'], ['html', { open: 'never' }]] : 'list',
  use: { trace: 'retain-on-failure', locale: 'en-GB' },
  projects: [
    { name: 'computer', use: { ...devices['Desktop Chrome'], ...channel } },
    { name: 'phone', use: { ...devices['Pixel 7'], ...channel } },
    {
      name: 'firefox',
      use: {
        ...devices['Desktop Firefox'],
        // The scanner plays sounds. Chromium is silent without a window, Firefox is not.
        launchOptions: { firefoxUserPrefs: { 'media.volume_scale': '0.0' } },
      },
    },
  ],
});
