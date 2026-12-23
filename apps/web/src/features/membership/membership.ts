import { queryOptions } from '@tanstack/react-query';
import { MembershipOfPerson } from '@wbssms/shared/membership';
import { request } from '../../api.ts';
import { peopleKey } from '../people/people.ts';

export const membershipQuery = (personId: string) =>
  queryOptions({
    queryKey: [...peopleKey, 'membership', personId],
    queryFn: () => request(MembershipOfPerson, 'GET', `/people/${personId}/membership`),
    // Each request for a child is logged as a view, which coming back to the window is not.
    refetchOnWindowFocus: false,
  });
