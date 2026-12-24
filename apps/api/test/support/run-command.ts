import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import type { TestDatabase } from './postgres.ts';
import { ENCRYPTION_KEY } from './system.ts';

/**
 * Runs a command of `src/commands/` as its own process, the way whoever installs or looks after the
 * system does, typing in the password.
 */
export function runCommand(
  command: 'setup' | 'restore-access' | 'fill',
  database: TestDatabase,
  { username, password }: { username: string; password: string },
  { encryptionKey = ENCRYPTION_KEY, more = [] as string[] } = {},
): Promise<{ exitCode: number | null; output: string }> {
  const file = fileURLToPath(new URL(`../../src/commands/${command}.ts`, import.meta.url));
  return new Promise((resolve, reject) => {
    const running = spawn(process.execPath, ['--import', 'tsx', file, username, ...more], {
      env: { ...process.env, DATABASE_URL: database.applicationUrl, ENCRYPTION_KEY: encryptionKey },
    });
    let output = '';
    running.stdout.on('data', (data: Buffer) => (output += data.toString()));
    running.stderr.on('data', (data: Buffer) => (output += data.toString()));
    running.on('error', reject);
    running.on('close', (exitCode) => resolve({ exitCode, output }));
    running.stdin.end(`${password}\n`);
  });
}
