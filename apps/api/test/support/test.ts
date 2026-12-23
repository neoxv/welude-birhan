import { test as base } from 'vitest';
import { startTestSystem, type TestSystem } from './system.ts';

/** `test` with a `system` of its own: nothing one test does can reach another. */
export const test = base.extend<{ system: TestSystem }>({
  // Vitest requires the empty pattern to see that this needs no other fixture.
  // eslint-disable-next-line no-empty-pattern
  system: async ({}, use) => {
    const system = await startTestSystem();
    await use(system);
    await system.stop();
  },
});
