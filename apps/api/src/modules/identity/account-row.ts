import { HttpStatus } from '@nestjs/common';
import { eq } from 'drizzle-orm';
import { ApiError } from '../../platform/api-error.ts';
import type { Database } from '../../platform/database/database.ts';
import { account } from './tables.ts';

export type AccountRow = typeof account.$inferSelect;

/**
 * Reads an account and makes every other change to it wait until this transaction ends: attempts to
 * sign in, sessions that start, roles, passwords and two-step sign-in. So each of them sees what the
 * one before it did.
 */
export async function lockAccount(database: Database, id: string): Promise<AccountRow> {
  if (!database.inTransaction) throw new Error('A lock lasts only as long as a transaction');
  const [found] = await database.connection
    .select()
    .from(account)
    .where(eq(account.id, id))
    .for('update');
  if (!found) throw userNotFound();
  return found;
}

export const userNotFound = () =>
  new ApiError(HttpStatus.NOT_FOUND, 'identity.user_not_found', 'There is no such user');
