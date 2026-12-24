import { AsyncLocalStorage } from 'node:async_hooks';
import { type OnApplicationShutdown, Logger } from '@nestjs/common';
import { drizzle, type NodePgDatabase } from 'drizzle-orm/node-postgres';
import pg from 'pg';

type Connection = Pick<
  NodePgDatabase,
  | 'select'
  | 'selectDistinct'
  | 'selectDistinctOn'
  | 'insert'
  | 'update'
  | 'delete'
  | 'execute'
  | 'with'
  | '$with'
  | '$count'
>;

interface Transaction {
  connection: Pick<NodePgDatabase, 'transaction'> & Connection;
  outer: Transaction | undefined;
  /** The transaction now running inside this one. */
  part?: Promise<unknown> | undefined;
  hasEnded: boolean;
}

/**
 * Access to PostgreSQL. Inside `transaction`, every query made through `connection` joins that
 * transaction, including queries made by other modules, so a change and what it causes elsewhere are
 * saved together or not at all. Work that outlives its transaction gets an error, not a connection.
 */
export class Database implements OnApplicationShutdown {
  readonly #pool: pg.Pool;
  readonly #database: NodePgDatabase;
  readonly #current = new AsyncLocalStorage<Transaction>();

  constructor(url: string) {
    // PostgreSQL compiles a query that it expects to be expensive. Ours are answered in a few
    // milliseconds, and the search took 20 times as long with it.
    this.#pool = new pg.Pool({ connectionString: url, max: 10, options: '-c jit=off' });
    // Without a listener, losing an idle connection (a database restart) would end the process.
    this.#pool.on('error', (error: NodeJS.ErrnoException) =>
      new Logger(Database.name).error(`Idle connection lost: ${error.code ?? error.name}`),
    );
    // The same for one in use, such as by a long transaction. Its query fails too, which says enough.
    this.#pool.on('connect', (client) => client.on('error', () => {}));
    this.#database = drizzle(this.#pool);
  }

  get connection(): Connection {
    return this.#usable()?.connection ?? this.#database;
  }

  get inTransaction(): boolean {
    return this.#usable() !== undefined;
  }

  /**
   * Runs `work` in a transaction. A call inside another transaction makes a part of it: if the part
   * fails, only its own changes are undone, and the caller may catch the error and go on.
   */
  async transaction<T>(work: () => Promise<T>): Promise<T> {
    const outer = this.#usable();
    const result = (outer?.connection ?? this.#database).transaction(async (connection) => {
      const current: Transaction = { connection, outer, hasEnded: false };
      try {
        return await this.#current.run(current, work);
      } finally {
        current.hasEnded = true;
        // A part that nobody waited for must let go of the connection before it is given back.
        await current.part?.catch(() => {});
      }
    });
    if (!outer) return result;
    outer.part = result;
    try {
      return await result;
    } finally {
      outer.part = undefined;
    }
  }

  /** The transaction around the caller, if there is one. */
  #usable(): Transaction | undefined {
    const current = this.#current.getStore();
    for (let around = current; around; around = around.outer) {
      if (around.hasEnded) throw new Error('This transaction has ended. Wait for all work in it');
    }
    if (current?.part) throw new Error('Wait for the transaction inside this one before going on');
    return current;
  }

  async onApplicationShutdown(): Promise<void> {
    await this.#pool.end();
  }
}
