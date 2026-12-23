import { isDeepStrictEqual } from 'node:util';

export type Json = string | number | boolean | null | Json[] | { [key: string]: Json };

/** Stands in the log for values that must not be there. It shows only that the field changed. */
export const SENSITIVE = { sensitive: true } as const;

export type Changes = Record<string, { old: Json; new: Json } | typeof SENSITIVE>;

/**
 * The fields that differ between two versions of a record, where null means that it did not exist.
 * `sensitive` names the fields whose values must stay out of the log, or says `'all'`. It has no
 * default, so that every caller decides.
 */
export function changesBetween<T extends { [K in keyof T]: Json }>(
  before: T | null,
  after: T | null,
  { sensitive }: { sensitive: 'all' | readonly (keyof T & string)[] },
): Changes {
  const changes: Changes = {};
  const fields = new Set([...Object.keys(before ?? {}), ...Object.keys(after ?? {})]);
  for (const field of fields as Set<keyof T & string>) {
    const change = { old: before?.[field] ?? null, new: after?.[field] ?? null };
    if (isDeepStrictEqual(change.old, change.new)) continue;
    const isSensitive = sensitive === 'all' || sensitive.includes(field);
    changes[field] = isSensitive ? SENSITIVE : change;
  }
  return changes;
}
