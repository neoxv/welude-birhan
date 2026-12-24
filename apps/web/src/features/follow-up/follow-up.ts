import { queryOptions, useQueries } from '@tanstack/react-query';
import {
  AgesUnlikeCategory,
  BirthDatesToReview,
  ChildrenWithoutGuardian,
  OldDatesToCheck,
  PeopleOutsideSection,
  PeopleTurned18,
  ProbationsEnding,
} from '@wbssms/shared/follow-up';
import { request } from '../../api.ts';
import { peopleKey } from '../people/people.ts';

/** What the API answers at `/follow-up/<path>`. */
const contracts = {
  'turned-18': PeopleTurned18,
  'birth-dates': BirthDatesToReview,
  ages: AgesUnlikeCategory,
  guardians: ChildrenWithoutGuardian,
  probations: ProbationsEnding,
  sections: PeopleOutsideSection,
  'old-dates': OldDatesToCheck,
};
export type ListPath = keyof typeof contracts;

interface Lists {
  'turned-18': PeopleTurned18;
  'birth-dates': BirthDatesToReview;
  ages: AgesUnlikeCategory;
  guardians: ChildrenWithoutGuardian;
  probations: ProbationsEnding;
  sections: PeopleOutsideSection;
  'old-dates': OldDatesToCheck;
}
export type ListRow<P extends ListPath> = Lists[P]['items'][number];

/** One page of a list, as it is today. A change to anyone may take them off it or put them on it. */
export const followUpQuery = <P extends ListPath>(path: P, page: number) =>
  queryOptions({
    queryKey: [...peopleKey, 'follow-up', path, page],
    queryFn: () =>
      request<Lists[ListPath]>(
        contracts[path],
        'GET',
        `/follow-up/${path}?page=${page}`,
      ) as Promise<Lists[P]>,
  });

/** Whether each of these lists has come, or could not be read. */
export const useAllAnswered = (paths: readonly ListPath[]): boolean =>
  useQueries({ queries: paths.map((path) => followUpQuery(path, 1)) }).every(
    ({ isPending }) => !isPending,
  );

/** How many people are on each of these lists, as soon as it is known. */
export function useCounts(paths: readonly ListPath[]): (number | undefined)[] {
  return useQueries({ queries: paths.map((path) => followUpQuery(path, 1)) }).map(
    ({ data }) => data?.total,
  );
}
