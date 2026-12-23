import type { Type } from '@nestjs/common';
import { createApp } from '../../src/create-app.ts';
import { Accounts } from '../../src/modules/identity/index.ts';
import { missingAuditTexts } from './audit.ts';
import { TestClient } from './client.ts';
import { createDatabase, type TestDatabase } from './postgres.ts';
import { SettableClock } from './settable-clock.ts';

/** The first System Administrator of every test system. */
export const ADMINISTRATOR = { username: 'almaz', password: 'made-up-passphrase' };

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
  const app = await createApp({ databaseUrl: database.applicationUrl, port: 0 }, clock, modules);
  // The setup command itself is tested in first-administrator.test.ts; starting it here for every
  // test would take longer than most tests do.
  if (administrator) await app.get(Accounts).createFirstSystemAdministrator(ADMINISTRATOR);
  await app.listen(0, '127.0.0.1');
  const url = await app.getUrl();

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
