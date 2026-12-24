import { z } from 'zod';

/** The defaults in compose.yaml. Everyone can read them there, so they protect nothing. */
const TRIAL_DATABASE_PASSWORD = 'local-trial-only';
const TRIAL_ENCRYPTION_KEY = Buffer.alloc(32, 'local-trial-only');

const Environment = z.object({
  DATABASE_URL: z.url(),
  /** `openssl rand -base64 32` makes one. */
  ENCRYPTION_KEY: z
    .base64('must be base64')
    .transform((text) => Buffer.from(text, 'base64'))
    .refine((key) => key.length === 32, 'must be 32 bytes in base64'),
  PORT: z.coerce.number().int().default(3000),
});

export interface Config {
  databaseUrl: string;
  /** 32 bytes. See `Encryption`. */
  encryptionKey: Buffer;
  port: number;
}

export function readConfig(environment: NodeJS.ProcessEnv = process.env): Config {
  const values = Environment.parse(environment);
  return {
    databaseUrl: values.DATABASE_URL,
    encryptionKey: values.ENCRYPTION_KEY,
    port: values.PORT,
  };
}

/** For everything that whoever runs the server starts, so that nobody goes on with them unnoticed. */
export function warnOfTrialSettings({ databaseUrl, encryptionKey }: Config): void {
  const warn = (problem: string) =>
    console.warn(`WARNING: ${problem} before anything real is entered. See .env.example.`);
  if (encryptionKey.equals(TRIAL_ENCRYPTION_KEY)) {
    warn(
      'ENCRYPTION_KEY is the public trial key, so encrypted values are not secret. Set a key of your own',
    );
  }
  if (new URL(databaseUrl).password === TRIAL_DATABASE_PASSWORD) {
    warn('The database has the public trial password. Choose passwords of your own for it');
  }
}
