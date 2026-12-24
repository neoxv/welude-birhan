/** PostgreSQL takes at most 65,535 values in one statement, and others must be answered in between. */
const AT_ONCE = 500;

/** Runs a query for some of the items at a time, and gives all rows that it answered. */
export async function inChunks<T, R>(
  items: readonly T[],
  query: (some: T[]) => PromiseLike<R[]>,
): Promise<R[]> {
  const rows: R[] = [];
  await forChunks(items, async (some) => void rows.push(...(await query(some))));
  return rows;
}

/** Runs a statement for some of the items at a time. Say how many if each needs few values or none. */
export async function forChunks<T>(
  items: readonly T[],
  statement: (some: T[]) => PromiseLike<unknown>,
  atOnce = AT_ONCE,
): Promise<void> {
  for (let start = 0; start < items.length; start += atOnce) {
    await statement(items.slice(start, start + atOnce));
  }
}
