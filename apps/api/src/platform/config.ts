import { z } from 'zod';

const Environment = z.object({
  DATABASE_URL: z.url(),
  PORT: z.coerce.number().int().default(3000),
});

export interface Config {
  databaseUrl: string;
  port: number;
}

export function readConfig(environment: NodeJS.ProcessEnv = process.env): Config {
  const values = Environment.parse(environment);
  return { databaseUrl: values.DATABASE_URL, port: values.PORT };
}
