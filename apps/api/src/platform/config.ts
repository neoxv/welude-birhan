import { z } from 'zod';

/** The default in compose.yaml. Everyone can read it there, so it protects nothing. */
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

/** For everything that whoever runs the server starts, so that nobody goes on with it unnoticed. */
export function warnOfTrialKey({ encryptionKey }: Config): void {
  if (!encryptionKey.equals(TRIAL_ENCRYPTION_KEY)) return;
  console.warn(
    'WARNING: ENCRYPTION_KEY is the public trial key, so encrypted values are not secret. Set a key of your own before anything real is entered. See .env.example.',
  );
}
