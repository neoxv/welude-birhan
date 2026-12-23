import 'reflect-metadata';
import { createInterface } from 'node:readline/promises';
import { Writable } from 'node:stream';
import { NestFactory } from '@nestjs/core';
import { NewPassword, Username } from '@wbssms/shared/identity';
import { z } from 'zod';
import { createRootModule } from '../create-app.ts';
import { Accounts } from '../modules/identity/index.ts';
import { readConfig, warnOfTrialKey } from '../platform/config.ts';
import { logUncaughtErrors, SafeLogger } from '../platform/safe-log.ts';

const Credentials = z.object({ username: Username, password: NewPassword });

/**
 * Runs a command on one account: `<command> [username]`. It asks for the password, so that it stays
 * out of the shell's history. `work` answers with what to tell.
 */
export async function runAccountCommand(
  work: (
    accounts: Accounts,
    credentials: z.infer<typeof Credentials>,
  ) => Promise<{ done: string } | { refused: string }>,
): Promise<void> {
  logUncaughtErrors();
  const config = readConfig();
  warnOfTrialKey(config);
  const given = {
    username: process.argv[2] ?? (await ask('Username: ')),
    password: await ask('New password: ', { hidden: true }),
  };
  const credentials = Credentials.safeParse(given);
  if (!credentials.success) {
    const problems = credentials.error.issues.map(
      ({ path, message }) => `${path.join('.')} ${message}`,
    );
    return fail(problems.join('\n'));
  }

  const app = await NestFactory.createApplicationContext(await createRootModule(config), {
    logger: new SafeLogger({ logLevels: ['error', 'warn', 'fatal'] }),
    abortOnError: false,
  });
  try {
    const result = await work(app.get(Accounts), credentials.data);
    if ('done' in result) console.log(result.done);
    else fail(result.refused);
  } finally {
    await app.close();
  }
}

function fail(message: string): void {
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
