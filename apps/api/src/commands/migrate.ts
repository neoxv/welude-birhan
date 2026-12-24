import { z } from 'zod';
import { migrate } from '../platform/database/migrate.ts';
import { logUncaughtErrors } from '../platform/safe-log.ts';

logUncaughtErrors();

const { DATABASE_OWNER_URL, DATABASE_URL } = z
  .object({ DATABASE_OWNER_URL: z.url(), DATABASE_URL: z.url() })
  .parse(process.env);

await migrate({ ownerUrl: DATABASE_OWNER_URL, applicationUrl: DATABASE_URL, log: console.log });
console.log('Database is up to date');
