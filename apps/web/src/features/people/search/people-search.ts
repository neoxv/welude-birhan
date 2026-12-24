import { keepPreviousData, queryOptions } from '@tanstack/react-query';
import { People } from '@wbssms/shared/people';
import { PeopleFilters, PeopleSearch, type PeopleSearchPage } from '@wbssms/shared/people-search';
import { type To, useLocation } from 'react-router';
import { request } from '../../../api.ts';
import { peopleKey } from '../people.ts';

export const searchQuery = (search: PeopleSearchPage) =>
  queryOptions({
    queryKey: [...peopleKey, 'search', search],
    queryFn: () => request(People, 'POST', '/people/search', search),
    placeholderData: keepPreviousData,
    // A search counts as something that the user does, and these two happen by themselves.
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
  });

/**
 * The address of a search, so that going back and keeping or sending a link work. What was typed may
 * be a name or a phone, so it stands behind the #, a part that a browser never sends to a server.
 */
export function addressOf(
  { text, ...filters }: PeopleSearch,
  page = 1,
  /** For a page other than the register that searches in the same way, with what else it is about. */
  { pathname = '/members', more = {} }: { pathname?: string; more?: Record<string, string> } = {},
): To {
  const parameters = new URLSearchParams(more);
  for (const [name, value] of Object.entries(filters)) {
    // A filter that was removed is there without a value.
    if ((value as unknown) !== undefined) parameters.set(name, String(value));
  }
  if (page > 1) parameters.set('page', String(page));
  return {
    pathname,
    search: parameters.toString(),
    hash: text ? new URLSearchParams({ text }).toString() : '',
  };
}

/** The search that the address holds. Leaves out what cannot be searched for. */
export function useSearchAddress(): { search: PeopleSearch; page: number } {
  const location = useLocation();
  const parameters = new URLSearchParams(location.search);
  const filters = Object.fromEntries(
    Object.entries(PeopleFilters.shape).flatMap(([name, schema]) => {
      const { data } = schema.safeParse(parameters.get(name) ?? undefined);
      return data === undefined ? [] : [[name, data]];
    }),
  ) as PeopleFilters;
  const typed = new URLSearchParams(location.hash.slice(1)).get('text') ?? undefined;
  const text = PeopleSearch.shape.text.safeParse(typed).data;
  return {
    search: { ...filters, ...(text && { text }) },
    page: Math.max(1, Math.trunc(Number(parameters.get('page'))) || 1),
  };
}
