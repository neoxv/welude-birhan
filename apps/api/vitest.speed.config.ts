import { defineConfig } from 'vitest/config';

/**
 * The tests that judge how long something takes. They run one file at a time, because they would
 * measure whatever runs beside them as well.
 */
export default defineConfig({
  test: {
    include: ['test/**/*.speed.ts'],
    globalSetup: 'test/support/global-setup.ts',
    fileParallelism: false,
    // Only for tests that hang.
    testTimeout: 30_000,
    hookTimeout: 60_000,
  },
});
