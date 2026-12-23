import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['test/**/*.test.ts'],
    globalSetup: 'test/support/global-setup.ts',
    maxWorkers: Number(process.env.TEST_WORKERS ?? 4),
    testTimeout: 15_000,
    hookTimeout: 60_000,
  },
});
