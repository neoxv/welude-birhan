import { queryOptions, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Family } from '@wbssms/shared/family';
import { useTranslation } from 'react-i18next';
import { request } from '../../api.ts';
import { listsQuery, useSettingNames } from '../../school.ts';
import { peopleKey } from '../people/people.ts';

export const familyQuery = (personId: string) =>
  queryOptions({
    queryKey: [...peopleKey, 'family', personId],
    queryFn: () => request(Family, 'GET', `/people/${personId}/family`),
    // Each request for a child is logged as a view, which coming back to the window is not.
    refetchOnWindowFocus: false,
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

/** Says what a relative is, and whether they are the primary guardian. */
export function useRelationshipName(): (tie: Family['dependants'][number]) => string {
  const { t } = useTranslation();
  const nameOf = useSettingNames();
  const { data } = useQuery(listsQuery);
  return ({ relationshipId, isPrimaryGuardian }) => {
    const item = data?.lists.relationships.find(({ id }) => id === relationshipId);
    const name = item ? nameOf('items.relationships', item) : '';
    if (!isPrimaryGuardian) return name;
    const primary = t('family:primaryGuardian');
    return item?.code === 'guardian' ? primary : `${name} (${primary})`;
  };
}
