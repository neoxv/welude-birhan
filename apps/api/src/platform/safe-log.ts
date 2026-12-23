import { ConsoleLogger } from '@nestjs/common';
import { DrizzleQueryError } from 'drizzle-orm';
import pg from 'pg';

/**
 * Writes errors to the server log without the values of the query that failed. Those can be a name,
 * a phone number or a password hash, and more people can read the log than the register.
 */
export class SafeLogger extends ConsoleLogger {
  override error(message: unknown, ...rest: unknown[]): void {
    super.error(withoutValues(message), ...rest.map(withoutValues));
  }

  override fatal(message: unknown, ...rest: unknown[]): void {
    super.fatal(withoutValues(message), ...rest.map(withoutValues));
  }

  override warn(message: unknown, ...rest: unknown[]): void {
    super.warn(withoutValues(message), ...rest.map(withoutValues));
  }
}

/** Ends the process on an error that nobody caught. Node itself would print it with every value. */
export function logUncaughtErrors(): void {
  process.on('uncaughtException', (error) => {
    new SafeLogger().fatal(error);
    process.exit(1);
  });
}

function withoutValues(logged: unknown): unknown {
  if (!(logged instanceof Error)) return logged;
  const { cause } = logged;
  const safeCause = withoutValues(cause);
  if (logged instanceof DrizzleQueryError) {
    // The query has `$1` where the values were.
    return copy(logged, `Failed query: ${logged.query}`, safeCause);
  }
  if (logged instanceof pg.DatabaseError) return copy(logged, describe(logged), safeCause);
  return safeCause === cause ? logged : copy(logged, logged.message, safeCause);
}

function copy(error: Error, message: string, cause: unknown): Error {
  const safe = new Error(message, cause === undefined ? undefined : { cause });
  safe.name = error.name;
  // The stack begins with the message, which can have lines that look like a place in the code.
  const { stack = '' } = error;
  const messageAt = stack.indexOf(error.message);
  const places = messageAt < 0 ? '' : stack.slice(messageAt + error.message.length);
  safe.stack = `${error.name}: ${message}${places}`;
  return safe;
}

/** The classes of errors whose message is about the database and not about a value. */
const ABOUT_THE_DATABASE = /^(08|25|40|42|53|55|57|58|XX)/;

function describe({ code = '', message, table, column, constraint }: pg.DatabaseError): string {
  const parts = Object.entries({ table, column, constraint })
    .filter(([, name]) => name)
    .map(([part, name]) => `${part} ${name}`);
  const reason = ABOUT_THE_DATABASE.test(code) ? message : 'message left out, it may hold a value';
  return [`PostgreSQL error ${code}`, ...parts, reason].join(', ');
}
