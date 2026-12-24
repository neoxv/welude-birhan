import type { Type } from '@nestjs/common';
import { createApp } from '../../src/create-app.ts';
import { AccountProtection, Accounts } from '../../src/modules/identity/index.ts';
import { FileTurns } from '../../src/modules/reports/index.ts';
import { DailyJobs } from '../../src/platform/daily-jobs.ts';
import { missingAuditTexts } from './audit.ts';
import { TestClient } from './client.ts';
import { createDatabase, type TestDatabase } from './postgres.ts';
import { SettableClock } from './settable-clock.ts';

/** What `openssl rand -base64 32` would print, for encrypting made-up data. */
export const ENCRYPTION_KEY = Buffer.alloc(32, 'test-only').toString('base64');
/** The default in compose.yaml. */
export const TRIAL_KEY = 'bG9jYWwtdHJpYWwtb25seWxvY2FsLXRyaWFsLW9ubHk=';
const TEST_KEY = Buffer.from(ENCRYPTION_KEY, 'base64');

/** The first System Administrator of every test system. */
export const ADMINISTRATOR = { username: 'almaz', password: 'made-up-passphrase' };

/**
 * Every test needs an administrator, many move the clock by days, and few are about signing in. So a
 * test system starts out without these two rules of AccountProtection, whose methods these replace.
 */
const RELAXED: Partial<AccountProtection> = {
  needsTwoStep: () => false,
  idleMinutes: () => Promise.resolve(Number.MAX_SAFE_INTEGER / 60_000),
};

interface Options {
  /** The time on the system's clock, which stands still until the test moves it. */
  now?: string;
  /** False leaves the system as it is before the setup command has run. */
  administrator?: boolean;
  /** Nest modules added to the real ones, such as the example in example-module.ts. */
  modules?: Type[];
}

/** The real API on a free port, with a database of its own and a clock the test controls. */
export interface TestSystem {
  url: string;
  clock: SettableClock;
  database: TestDatabase;
  /** A browser that has not signed in. */
  client: () => TestClient;
  signIn: (credentials: { username: string; password: string }) => Promise<TestClient>;
  signInAsAdministrator: () => Promise<TestClient>;
  /** Turns on the rules that `RELAXED` leaves out, as they always are in the real system. */
  protectAccounts: (fully?: boolean) => void;
  /** How many report files are made at once. Otherwise it depends on the computer. */
  makeFilesAtOnce: (count: number) => void;
  /** Does what the real system does once a day by itself. Fails if a job fails. */
  runDailyJobs: () => Promise<void>;
  /** Lets the daily jobs run by themselves, as in the real system. */
  startDailyJobs: (checkEvery: number) => void;
  /** Another copy of the API on the same database and clock. Stop it before the system. */
  startCopy: () => Promise<Pick<TestSystem, 'url' | 'runDailyJobs' | 'stop'>>;
  /** Fails if the audit log holds something that an Auditor could not read. */
  stop: () => Promise<void>;
}

export async function startTestSystem({
  now = '2026-12-20T09:00:00Z',
  administrator = true,
  modules = [],
}: Options = {}): Promise<TestSystem> {
  const clock = new SettableClock(now);
  const database = await createDatabase();
  const config = { databaseUrl: database.applicationUrl, encryptionKey: TEST_KEY, port: 0 };
  const app = await createApp(config, clock, modules);
  // The setup command itself is tested in first-administrator.test.ts; starting it here for every
  // test would take longer than most tests do.
  if (administrator) await app.get(Accounts).createFirstSystemAdministrator(ADMINISTRATOR);
  await app.listen(0, '127.0.0.1');
  const url = await app.getUrl();

  const protection = app.get(AccountProtection);
  const protectAccounts = (fully = true) => {
    if (fully) for (const rule of Object.keys(RELAXED)) Reflect.deleteProperty(protection, rule);
    else Object.assign(protection, RELAXED);
  };
  protectAccounts(false);

  const client = () => new TestClient(url);
  const signIn: TestSystem['signIn'] = async (credentials) => {
    const signedIn = client();
    const { status, body } = await signedIn.post('/api/session', credentials);
    if (status !== 201) {
      throw new Error(
        `${credentials.username} could not sign in: ${status} ${JSON.stringify(body)}`,
      );
    }
    return signedIn;
  };

  return {
    url,
    clock,
    database,
    client,
    signIn,
    signInAsAdministrator: () => signIn(ADMINISTRATOR),
    protectAccounts,
    makeFilesAtOnce: (count) => (app.get(FileTurns, { strict: false }).atOnce = count),
    runDailyJobs: () => app.get(DailyJobs).run(),
    startDailyJobs: (checkEvery) => app.get(DailyJobs).start(checkEvery),
    startCopy: async () => {
      const copy = await createApp(config, clock, modules);
      await copy.listen(0, '127.0.0.1');
      return {
        url: await copy.getUrl(),
        runDailyJobs: () => copy.get(DailyJobs).run(),
        stop: () => copy.close(),
      };
    },
    stop: async () => {
      const missing = await missingAuditTexts(database);
      await app.close();
      await database.drop();
      if (missing.length > 0) {
        throw new Error(`Add these texts, which the audit log needs: ${missing.join(', ')}`);
      }
    },
  };
}
