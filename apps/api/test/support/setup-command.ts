import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import type { TestDatabase } from './postgres.ts';

const command = fileURLToPath(new URL('../../src/commands/setup.ts', import.meta.url));

/** Runs the setup command as its own process, the way an installer does, typing in the password. */
export function runSetup(
  database: TestDatabase,
  { username, password }: { username: string; password: string },
): Promise<{ exitCode: number | null; output: string }> {
  return new Promise((resolve, reject) => {
    const setup = spawn(process.execPath, ['--import', 'tsx', command, username], {
      env: { ...process.env, DATABASE_URL: database.applicationUrl },
    });
    let output = '';
    setup.stdout.on('data', (data: Buffer) => (output += data.toString()));
    setup.stderr.on('data', (data: Buffer) => (output += data.toString()));
    setup.on('error', reject);
    setup.on('close', (exitCode) => resolve({ exitCode, output }));
    setup.stdin.end(`${password}\n`);
  });
}
