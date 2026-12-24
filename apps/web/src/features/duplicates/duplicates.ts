import { queryOptions } from '@tanstack/react-query';
import { DuplicateSearch, type NewAs, PossibleDuplicates } from '@wbssms/shared/duplicates';
import type { Gender, Names, NewPerson, PersonSummary, Relative } from '@wbssms/shared/people';
import { ApiFailure, command, onlyWhenAsked, request } from '../../api.ts';

type NewRelative = Extract<Relative, { kind: 'new' }>;

/** Someone new whom the officer is asked about: what to search by, and what else to compare. */
export interface Newcomer {
  search: DuplicateSearch;
  gender?: Gender;
  sectionId?: string | undefined;
  guardian?: Names;
  /** Whom the officer has decided to be somebody else. */
  notDuplicateOf: string[];
}

export function newcomerOf(person: NewPerson): Newcomer {
  const { givenName, fatherName, grandfatherName, personal, contact, sectionId } = person;
  const relative = person.family.guardian?.relative;
  const search = DuplicateSearch.parse({
    as: 'learner',
    ...{ givenName, fatherName, grandfatherName },
    birthDate: personal.birthDate,
    phones: contact.phones,
    onRecordAs: person.onRecordAs,
    ...(relative?.kind === 'new' && { guardian: relative, guardianPhones: relative.phones }),
    ...(relative?.kind === 'existing' && { guardianId: relative.id }),
  });
  return {
    search,
    gender: personal.gender,
    sectionId,
    ...(relative?.kind === 'new' && { guardian: relative }),
    notDuplicateOf: person.notDuplicateOf,
  };
}

export const newcomerOfRelative = ({
  givenName,
  fatherName,
  grandfatherName,
  phones,
  notDuplicateOf,
}: NewRelative): Newcomer => ({
  notDuplicateOf,
  search: DuplicateSearch.parse({
    as: 'relative',
    ...{ givenName, fatherName, grandfatherName },
    phones,
  }),
});

/** `asked` counts the refusals: after each, others may be alike than before. */
export const duplicatesQuery = (search: DuplicateSearch, asked: number) =>
  queryOptions({
    queryKey: ['duplicates', search, asked],
    queryFn: () => request(PossibleDuplicates, 'POST', '/duplicates/search', search),
    ...onlyWhenAsked,
    // Each search may be logged as a view of a child, and an old answer must not be decided about.
    gcTime: 0,
  });

/** On record only for another person, such as a guardian, and so still to be registered. */
export const isOnlyRelative = ({
  isLearner,
  isFormerLearner,
  memberNumber,
}: Partial<PersonSummary>) => isLearner === false && !isFormerLearner && !memberNumber;

/** Records that the new person is the one with this id. */
export const recordSamePerson = (id: string, as: NewAs) =>
  command('POST', `/duplicates/${id}/same-person`, { as });

/** Where in the request someone is undecided, or undefined if it failed for another reason. */
export const undecidedIn = (error: unknown): string[] | undefined =>
  error instanceof ApiFailure && error.code === 'duplicates.undecided'
    ? error.fields.map(({ path }) => path)
    : undefined;
