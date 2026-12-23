import { defineConfig } from 'vitest/config';

/** The quick tests that need no database: the shared package, translations and repository checks. */
export default defineConfig({
  test: {
    include: ['packages/**/*.test.ts', 'apps/web/**/*.test.{ts,tsx}', 'scripts/**/*.test.ts'],
    maxWorkers: Number(process.env.TEST_WORKERS ?? 4),
    testTimeout: 30_000,
  },
});
