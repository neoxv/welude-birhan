import { type RefObject, useEffect, useState } from 'react';
import type { ZodType } from 'zod';

export type Draft = { [field: string]: unknown };

/** Tells a field whether what was sent, or was to be sent, has something wrong in it. */
export type IsWrong = (field: string) => boolean;

/**
 * Reads a form whose inputs are named after the path of their field in the contract:
 * `contact.address.subCity`, `contact.phones.0`, or `work.skillIds[]` for one of several choices.
 * What was left empty is left out. `start` holds what must be there even if nothing was typed, so
 * that a missing field is found where it belongs.
 */
export function readInputs(form: HTMLFormElement, start: Draft): Draft {
  for (const [name, value] of new FormData(form)) {
    const text = String(value).trim();
    if (text) put(start, name.split('.'), text);
  }
  return start;
}

function put(branch: Draft, [field = '', ...rest]: string[], text: string): void {
  if (field.endsWith('[]')) {
    const list = field.slice(0, -2);
    branch[list] = [...((branch[list] as string[] | undefined) ?? []), text];
  } else if (rest.length === 0) branch[field] = text;
  else put((branch[field] ??= /^\d+$/.test(rest[0]!) ? [] : {}) as Draft, rest, text);
}

/**
 * Keeps which fields of a form are wrong. Whenever they are checked, it goes to the first one, once
 * that says so, and opens the part that it is in.
 */
export function useWrongFields(form: RefObject<HTMLFormElement | null>) {
  const [wrong, setWrong] = useState<string[]>([]);
  useEffect(() => {
    const first = form.current?.querySelector<HTMLElement>('[aria-invalid]');
    first?.closest('details')?.setAttribute('open', '');
    first?.focus();
  }, [form, wrong]);

  const isWrong: IsWrong = (field) =>
    wrong.some((path) => path === field || path.startsWith(`${field}.`));
  /** Checks a draft against its contract, and gives what can be sent. */
  const check = <T>(schema: ZodType<T>, draft: Draft): T | undefined => {
    const { data, error } = schema.safeParse(draft);
    setWrong(error?.issues.map(({ path }) => path.join('.')) ?? []);
    return data;
  };
  return { isWrong, check, setWrong };
}
