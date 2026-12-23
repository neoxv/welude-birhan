import { NewPerson } from '@wbssms/shared/people';

/** What each part of the form gets. A part names its inputs after the fields of `NewPerson`. */
export interface PartProps {
  /** Whether what was sent has something wrong at this field, such as `contact.phones.0`. */
  isWrong: (field: string) => boolean;
}

/**
 * Reads the whole form, whichever parts it has. The name of an input is the path of its field:
 * `contact.address.subCity`, `contact.phones.0`, or `work.skillIds[]` for one of several choices.
 * What was left empty is left out.
 */
export function readForm(form: HTMLFormElement) {
  // The essential details are there from the start, so that a missing one is found where it belongs.
  const draft: Branch = { personal: {}, contact: { phones: [undefined] } };
  for (const [name, value] of new FormData(form)) {
    const text = String(value).trim();
    if (text) put(draft, name.split('.'), text);
  }
  return NewPerson.safeParse(draft);
}

type Branch = Record<string, unknown>;

function put(branch: Branch, [field = '', ...rest]: string[], text: string): void {
  if (field.endsWith('[]')) {
    const list = field.slice(0, -2);
    branch[list] = [...((branch[list] as string[] | undefined) ?? []), text];
  } else if (rest.length === 0) branch[field] = text;
  else put((branch[field] ??= /^\d+$/.test(rest[0]!) ? [] : {}) as Branch, rest, text);
}
