import { EditableDetails, SpiritualDetails } from '@wbssms/shared/editing';
import { readInputs } from '../../form.ts';
import type { Details, Field } from './shown-details.ts';

const AllDetails = EditableDetails.extend(SpiritualDetails.shape);

type Read =
  | { details: Partial<Details> }
  /** The names of the inputs with something that cannot be right. */
  | { wrong: string[] };

/**
 * Reads these details from a form whose inputs are named after them, such as `phones.0`. What was
 * left empty is null, or an empty list.
 */
export function readDetails(form: HTMLFormElement, fields: readonly Field[]): Read {
  const typed = readInputs(form, {});
  // The phones close up where one was cleared. Their inputs stay where they are.
  const phones = Object.entries((typed.phones ?? {}) as Record<string, string>);
  const draft = Object.fromEntries(
    fields.map((field) => {
      if (field === 'phones') return [field, phones.map(([, phone]) => phone)];
      return [field, typed[field] ?? (field === 'skillIds' ? [] : null)];
    }),
  );
  const asked = AllDetails.pick(
    Object.fromEntries(fields.map((field) => [field, true])) as Record<Field, true>,
  );
  const { data, error } = asked.safeParse(draft);
  if (data) return { details: data };
  const nameOf = ([field, index, ...rest]: PropertyKey[]) =>
    [field, field === 'phones' ? phones[Number(index)]?.[0] : index, ...rest]
      .filter((part) => part !== undefined)
      .join('.');
  return { wrong: error.issues.map(({ path }) => nameOf(path)) };
}

/** The details that differ, as they are in `after`. */
export function changesBetween(
  before: Partial<Details>,
  after: Partial<Details>,
): Partial<Details> {
  // The order of the skills means nothing.
  const comparable = (field: string, value: unknown) =>
    JSON.stringify(field === 'skillIds' && Array.isArray(value) ? value.toSorted() : value);
  return Object.fromEntries(
    Object.entries(after).filter(
      ([field, value]) => comparable(field, value) !== comparable(field, before[field as Field]),
    ),
  );
}
