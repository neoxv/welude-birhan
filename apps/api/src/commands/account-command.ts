import 'reflect-metadata';
import { createInterface } from 'node:readline/promises';
import { Writable } from 'node:stream';
import { NestFactory } from '@nestjs/core';
import { NewPassword, Username } from '@wbssms/shared/identity';
import { z } from 'zod';
import { createRootModule } from '../create-app.ts';
import { Accounts } from '../modules/identity/index.ts';
import { type Config, readConfig, warnOfTrialSettings } from '../platform/config.ts';
import { logUncaughtErrors, SafeLogger } from '../platform/safe-log.ts';

const Credentials = z.object({ username: Username, password: NewPassword });

/**
 * Reads the settings, and asks whoever runs a command for an account: `<command> [username]`. The
 * password is typed, so that it stays out of the shell's history. Tells what is wrong and answers with
 * nothing if the two cannot be used.
 */
export async function askCredentials(): Promise<
  { config: Config; credentials: z.infer<typeof Credentials> } | undefined
> {
  logUncaughtErrors();
  const config = readConfig();
  warnOfTrialSettings(config);
  const given = {
    username: process.argv[2] ?? (await ask('Username: ')),
    password: await ask('New password: ', { hidden: true }),
  };
  const credentials = Credentials.safeParse(given);
  if (credentials.success) return { config, credentials: credentials.data };
  const problems = credentials.error.issues.map(
    ({ path, message }) => `${path.join('.')} ${message}`,
  );
  fail(problems.join('\n'));
  return undefined;
}

/** Runs a command on one account. `work` answers with what to tell. */
export async function runAccountCommand(
  work: (
    accounts: Accounts,
    credentials: z.infer<typeof Credentials>,
  ) => Promise<{ done: string } | { refused: string }>,
): Promise<void> {
  const given = await askCredentials();
  if (!given) return;
  const { config, credentials } = given;

  const app = await NestFactory.createApplicationContext(await createRootModule(config), {
    logger: new SafeLogger({ logLevels: ['error', 'warn', 'fatal'] }),
    abortOnError: false,
  });
  try {
    const result = await work(app.get(Accounts), credentials);
    if ('done' in result) console.log(result.done);
    else fail(result.refused);
  } finally {
    await app.close();
  }
}

/** Tells why nothing was done. */
export function fail(message: string): void {
  console.error(message);
  process.exitCode = 1;
}

async function ask(question: string, { hidden = false } = {}): Promise<string> {
  process.stdout.write(question);
  const silence = new Writable({ write: (_chunk, _encoding, done) => done() });
  const terminal = createInterface({
    input: process.stdin,
    output: hidden ? silence : process.stdout,
    terminal: process.stdin.isTTY,
  });
  try {
    return await terminal.question('');
  } finally {
    terminal.close();
    if (hidden) process.stdout.write('\n');
  }
}
