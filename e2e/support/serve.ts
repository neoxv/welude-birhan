/**
 * Runs a test system as a process of its own, because the API needs a TypeScript loader that
 * supports Nest's decorators. The parent moves the clock by sending `{ now }`,
 * or passes `--start-now` to start at the present moment.
 */
import { startTestSystem } from '../../apps/api/test/support/system.ts';

const system = await startTestSystem(
  process.argv.includes('--start-now') ? { now: new Date().toISOString() } : {},
);

process.on('message', ({ now }: { now: string }) => {
  system.clock.set(now);
  process.send?.({ clockSet: true });
});
process.on('disconnect', () => void system.stop().then(() => process.exit()));
process.send?.({ url: system.url });
