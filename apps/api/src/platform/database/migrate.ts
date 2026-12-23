import { createHash } from 'node:crypto';
import { readdir, readFile } from 'node:fs/promises';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';

/** The account the API runs as. Migrations grant it exactly what each table needs. */
export const APPLICATION_ACCOUNT = 'wbssms_app';

const migrationsDirectory = fileURLToPath(new URL('../../../migrations', import.meta.url));
const migrationName = /^[a-z]+\/\d{12}_[a-z0-9_]+\.sql$/;

interface Options {
  /** Connects as the owner of the schemas. */
  ownerUrl: string;
  /** Connects as the application account; its password is taken from here. */
  applicationUrl: string;
  /** Holds a folder of SQL files for each module. */
  directory?: string;
  log?: (message: string) => void;
}

/** Applies every migration that has not run yet, oldest first, each in its own transaction. */
export async function migrate({
  ownerUrl,
  applicationUrl,
  directory = migrationsDirectory,
  log = () => {},
}: Options): Promise<void> {
  const migrations = await readMigrations(directory);
  const client = new pg.Client({ connectionString: ownerUrl });
  await client.connect();
  try {
    await client.query(`SELECT pg_advisory_lock(hashtext('wbssms.migrate'))`);
    await ensureApplicationAccount(client, applicationUrl);
    await client.query(`
      CREATE TABLE IF NOT EXISTS public.migration (
        name text PRIMARY KEY,
        checksum text NOT NULL,
        applied_at timestamptz NOT NULL DEFAULT now()
      )`);
    const { rows } = await client.query<{ name: string; checksum: string }>(
      'SELECT name, checksum FROM public.migration',
    );
    const applied = new Map(rows.map((row) => [row.name, row.checksum]));

    for (const { name, sql } of migrations) {
      const checksum = createHash('sha256').update(sql).digest('hex');
      if (applied.has(name)) {
        if (applied.get(name) !== checksum) {
          throw new Error(
            `Migration ${name} was changed after it ran. Add a new migration instead.`,
          );
        }
        continue;
      }
      await client.query('BEGIN');
      try {
        await client.query(sql);
        await client.query('INSERT INTO public.migration (name, checksum) VALUES ($1, $2)', [
          name,
          checksum,
        ]);
        await client.query('COMMIT');
      } catch (error) {
        await client.query('ROLLBACK');
        throw new Error(`Migration ${name} failed`, { cause: error });
      }
      log(`Applied ${name}`);
    }
  } finally {
    await client.end();
  }
}

/** Ordered by timestamp whatever the module, because a module may build on another's extension. */
async function readMigrations(directory: string): Promise<{ name: string; sql: string }[]> {
  const files = await readdir(directory, { recursive: true, withFileTypes: true });
  const migrations = await Promise.all(
    files
      .filter((file) => file.isFile() && !file.name.startsWith('.'))
      .map(async (file) => {
        const path = join(file.parentPath, file.name);
        const name = relative(directory, path).replaceAll('\\', '/');
        if (!migrationName.test(name)) {
          throw new Error(`${name} must be named <module>/<YYYYMMDDHHmm>_<what_it_does>.sql`);
        }
        return { name, order: file.name, sql: await readFile(path, 'utf8') };
      }),
  );
  return migrations.sort((a, b) => (a.order + a.name < b.order + b.name ? -1 : 1));
}

async function ensureApplicationAccount(client: pg.Client, applicationUrl: string): Promise<void> {
  const { username, password } = new URL(applicationUrl);
  if (username !== APPLICATION_ACCOUNT) {
    throw new Error(`DATABASE_URL must connect as ${APPLICATION_ACCOUNT}, not ${username}`);
  }
  const { rowCount } = await client.query('SELECT FROM pg_roles WHERE rolname = $1', [username]);
  await client.query(
    `${rowCount ? 'ALTER' : 'CREATE'} ROLE ${APPLICATION_ACCOUNT}
     LOGIN PASSWORD ${client.escapeLiteral(decodeURIComponent(password))}`,
  );
}
