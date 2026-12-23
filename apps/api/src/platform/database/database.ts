import { AsyncLocalStorage } from 'node:async_hooks';
import type { OnApplicationShutdown } from '@nestjs/common';
import { drizzle, type NodePgDatabase } from 'drizzle-orm/node-postgres';
import pg from 'pg';

type Connection = Pick<
  NodePgDatabase,
  | 'select'
  | 'selectDistinct'
  | 'insert'
  | 'update'
  | 'delete'
  | 'execute'
  | 'with'
  | '$with'
  | '$count'
>;

/**
 * Access to PostgreSQL. Inside `transaction`, every query made through `connection` joins that
 * transaction, including queries made by other modules, so a change and what it causes elsewhere are
 * saved together or not at all.
 */
export class Database implements OnApplicationShutdown {
  readonly #pool: pg.Pool;
  readonly #database: NodePgDatabase;
  readonly #current = new AsyncLocalStorage<Connection>();

  constructor(url: string) {
    this.#pool = new pg.Pool({ connectionString: url, max: 10 });
    // Without a listener, losing an idle connection (a database restart) would end the process.
    this.#pool.on('error', (error) =>
      console.error('Idle database connection lost:', error.message),
    );
    this.#database = drizzle(this.#pool);
  }

  get connection(): Connection {
    return this.#current.getStore() ?? this.#database;
  }

  get inTransaction(): boolean {
    return this.#current.getStore() !== undefined;
  }

  /** Runs `work` in a transaction. A call inside another transaction joins the outer one. */
  async transaction<T>(work: () => Promise<T>): Promise<T> {
    if (this.#current.getStore()) return work();
    return this.#database.transaction((transaction) => this.#current.run(transaction, work));
  }

  async onApplicationShutdown(): Promise<void> {
    await this.#pool.end();
  }
}
