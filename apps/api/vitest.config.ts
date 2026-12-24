import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['test/**/*.test.ts'],
    globalSetup: 'test/support/global-setup.ts',
    maxWorkers: Number(process.env.TEST_WORKERS ?? 4),
    // Only for tests that hang. A busy machine makes some take ten times as long as they do alone. Tests
    // that judge speed are `*.speed.ts`, see `vitest.speed.config.ts`.
    testTimeout: 30_000,
    hookTimeout: 60_000,
  },
});
