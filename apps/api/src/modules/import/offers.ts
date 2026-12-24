import type { ImportColumn } from '@wbssms/shared/import';
import { ConsentMethod, Gender } from '@wbssms/shared/people';
import { type ListItem, type ListName, nameOf, type Section } from '@wbssms/shared/settings';
import { Category, Status } from '@wbssms/shared/standing';
import { textsIn } from '../../platform/texts.ts';
import { plain } from './plain.ts';

const english = textsIn('en');
const amharic = textsIn('am');

/** The columns whose values are an item of a list in the settings. */
const listOf = {
  guardianRelationship: 'relationships',
  terminationReason: 'termination_reasons',
  educationLevel: 'education_levels',
  occupation: 'occupations',
  employment: 'employment',
  skills: 'skills',
} as const satisfies Partial<Record<ImportColumn, ListName>>;

/** What can be chosen in one column: what each English name stands for, found by `plain` names. */
export class Offer<T> extends Map<string, T> {
  /** As the template shows them, in order. */
  readonly names: { english: string; amharic: string }[] = [];

  offer(names: { english: string; amharic: string }, value: T): this {
    this.names.push(names);
    return this.set(plain(names.english), value);
  }
}

/** What can be chosen in the columns that offer a choice. */
export function offersOf(lists: Record<ListName, ListItem[]>, sections: readonly Section[]) {
  const items = (column: keyof typeof listOf) => {
    const list = listOf[column];
    return named(
      lists[list].filter(({ retired }) => !retired),
      `items.${list}`,
    );
  };
  return {
    gender: codes(Gender.options, (code) => `people:genders.${code}`),
    guardianRelationship: items('guardianRelationship'),
    consentMethod: codes(ConsentMethod.options, (code) => `family:methods.${code}`),
    section: named(sections, 'sections'),
    category: codes(Category.options, (code) => `membership:categories.${code}`),
    status: codes(Status.options, (code) => `membership:statuses.${code}`),
    terminationReason: items('terminationReason'),
    educationLevel: items('educationLevel'),
    occupation: items('occupation'),
    employment: items('employment'),
    skills: items('skills'),
  };
}
export type Offers = ReturnType<typeof offersOf>;

function named<T extends { code: string | null; name: string }>(
  items: readonly T[],
  texts: string,
) {
  const offer = new Offer<T>();
  for (const item of items) {
    offer.offer({ english: item.name, amharic: nameOf(amharic, texts, item) }, item);
  }
  return offer;
}

function codes<C extends string>(options: readonly C[], keyOf: (code: C) => string) {
  const offer = new Offer<C>();
  for (const code of options) {
    const key = keyOf(code);
    offer.offer({ english: english(key, {}), amharic: amharic(key, {}) }, code);
  }
  return offer;
}
