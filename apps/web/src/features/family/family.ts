import { queryOptions, useMutation, useQueryClient } from '@tanstack/react-query';
import { Family, Relatives } from '@wbssms/shared/family';
import { request } from '../../api.ts';
import { peopleKey } from '../people/people.ts';

export const familyQuery = (personId: string) =>
  queryOptions({
    queryKey: [...peopleKey, 'family', personId],
    queryFn: () => request(Family, 'GET', `/people/${personId}/family`),
    // Each request for a child is logged as a view, which coming back to the window is not.
    refetchOnWindowFocus: false,
  });

/** People on record with this name, to choose a relative from. */
export const relativesQuery = (name: string) =>
  queryOptions({
    queryKey: [...peopleKey, 'relatives', name],
    queryFn: () => request(Relatives, 'GET', `/relatives?name=${encodeURIComponent(name)}`),
    enabled: name !== '',
  });

/**
 * A change to a family, after which profiles are read again: they say what is missing. `onDone` is
 * called even if the form that made the change is gone by then.
 */
export function useFamilyChange<T>(
  change: (values: T) => Promise<void>,
  onDone: (values: T) => void,
) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: change,
    onSuccess: (_, values) => {
      onDone(values);
      return queryClient.invalidateQueries({ queryKey: peopleKey });
    },
  });
}
