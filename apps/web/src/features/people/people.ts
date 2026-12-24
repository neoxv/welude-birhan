import { queryOptions, useQuery } from '@tanstack/react-query';
import { PersonProfile } from '@wbssms/shared/people';
import { request } from '../../api.ts';
import { sectionsQuery, useSettingNames } from '../../school.ts';

/** Everything below it is read again after a change to anyone. */
export const peopleKey = ['people'];

export const personQuery = (id: string) =>
  queryOptions({
    queryKey: [...peopleKey, 'person', id],
    queryFn: () => request(PersonProfile, 'GET', `/people/${encodeURIComponent(id)}`),
    // Each request for a child is logged as a view, which coming back to the window is not.
    refetchOnWindowFocus: false,
  });

/** Gives the name of a Section by its id, in the user's language. */
export function useSectionNames(): (id: string) => string {
  const nameOf = useSettingNames();
  const { data } = useQuery(sectionsQuery);
  return (id) => {
    const section = data?.items.find((candidate) => candidate.id === id);
    return section ? nameOf('sections', section) : '';
  };
}
