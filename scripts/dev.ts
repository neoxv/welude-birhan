/**
 * Starts a throwaway system for looking at screens: PostgreSQL in Docker, the API, and the web
 * application, which updates as you edit it. Restart it after changing the API. Ctrl+C removes it all.
 */
import { fork } from 'node:child_process';
import { once } from 'node:events';
import { join } from 'node:path';
import { createServer } from 'vite';
import { startPostgres } from '../apps/api/test/support/postgres.ts';
import { ADMINISTRATOR } from '../e2e/support/administrator.ts';

const repository = join(import.meta.dirname, '..');
const postgres = await startPostgres();
const api = fork(join(repository, 'e2e/support/serve.ts'), ['--start-now'], {
  execArgv: ['--import', 'tsx'],
  env: { ...process.env, TSX_TSCONFIG_PATH: join(repository, 'apps/api/tsconfig.json') },
});
const [{ url }] = (await once(api, 'message')) as [{ url: string }];
const web = await createServer({
  root: join(repository, 'apps/web'),
  server: { host: 'localhost', port: Number(process.env.PORT ?? 5173), proxy: { '/api': url } },
});
await web.listen();
web.printUrls();
console.log(`  Sign in as ${ADMINISTRATOR.username} with the password ${ADMINISTRATOR.password}`);

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.once(signal, () => {
    void Promise.allSettled([web.close(), postgres.stop()]).then(() => process.exit());
  });
}
