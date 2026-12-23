/**
 * Runs a test system as a process of its own, because the API needs a TypeScript loader that
 * supports Nest's decorators. The parent moves the clock by sending `{ now }`, turns the rules that
 * protect accounts on or off with `{ protectAccounts }`,
 * or passes `--start-now` to start at the present moment.
 */
import { startTestSystem } from '../../apps/api/test/support/system.ts';

const system = await startTestSystem(
  process.argv.includes('--start-now') ? { now: new Date().toISOString() } : {},
);

process.on('message', (change: { now?: string; protectAccounts?: boolean }) => {
  if (change.now) system.clock.set(change.now);
  if (change.protectAccounts !== undefined) system.protectAccounts(change.protectAccounts);
  process.send?.({ changed: true });
});
process.on('disconnect', () => void system.stop().then(() => process.exit()));
process.send?.({ url: system.url });
