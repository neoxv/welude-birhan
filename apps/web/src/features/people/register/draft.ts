import { type Draft, type IsWrong, readInputs } from '../../../form.ts';

/** What each part of the form gets. A part names its inputs after the fields of `NewPerson`. */
export interface PartProps {
  /** Whether what was sent has something wrong at this field, such as `contact.phones.0`. */
  isWrong: IsWrong;
}

/**
 * Reads the whole form, whichever parts it has, as a draft of `NewPerson`. Without a phone in it, the
 * phone is what is wrong, unless one `isOnRecord`.
 */
export function readForm(form: HTMLFormElement, isOnRecord: boolean) {
  const draft = readInputs(form, { personal: {}, contact: { phones: [] } }) as {
    contact: { phones: unknown[] };
    form?: Draft;
    family?: { guardian?: { relative?: { kind?: string; phones?: unknown[] } } };
  };
  // One phone is needed. Whether a guardian who is on record has one, only the API knows.
  const guardian = draft.family?.guardian?.relative;
  const mayHavePhone = isOnRecord || guardian?.kind === 'existing' || guardian?.phones;
  if (draft.contact.phones.length === 0 && !mayHavePhone) draft.contact.phones = [undefined];
  return draft;
}
