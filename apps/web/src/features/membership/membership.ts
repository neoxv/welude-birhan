import type { IsoDate } from '@wbssms/shared/calendar';
import { keepPreviousData, queryOptions } from '@tanstack/react-query';
import { MembershipOfPerson } from '@wbssms/shared/membership';
import { PossibleCorrections } from '@wbssms/shared/membership-corrections';
import { type DecisionKind, PossibleDecisions, Timeline } from '@wbssms/shared/decisions';
import { Category, Status } from '@wbssms/shared/standing';
import { useTranslation } from 'react-i18next';
import { request } from '../../api.ts';
import { peopleKey, useSectionNames } from '../people/people.ts';

export const membershipQuery = (personId: string) =>
  queryOptions({
    queryKey: [...peopleKey, 'membership', personId],
    queryFn: () => request(MembershipOfPerson, 'GET', `/people/${personId}/membership`),
    // Each request for a child is logged as a view, which coming back to the window is not.
    refetchOnWindowFocus: false,
  });

export const timelineQuery = (personId: string) =>
  queryOptions({
    queryKey: [...peopleKey, 'timeline', personId],
    queryFn: () => request(Timeline, 'GET', `/people/${personId}/timeline`),
    // Each request for the reasons of decisions is logged as a view.
    refetchOnWindowFocus: false,
  });

/** What can be decided about a person with effect from a day. */
export const possibleDecisionsQuery = (personId: string, day: IsoDate) =>
  queryOptions({
    queryKey: [...peopleKey, 'decisions', personId, day],
    queryFn: () => request(PossibleDecisions, 'GET', `/people/${personId}/decisions?on=${day}`),
    // What was typed stays while another day is looked up.
    placeholderData: keepPreviousData,
    refetchOnWindowFocus: false,
  });

/** What can be corrected about a Membership. */
export const possibleCorrectionsQuery = (personId: string) =>
  queryOptions({
    queryKey: [...peopleKey, 'corrections', personId],
    queryFn: () =>
      request(PossibleCorrections, 'GET', `/people/${personId}/membership/corrections`),
    refetchOnWindowFocus: false,
  });

/** The names of what a change can be to: a Status, a Category, or a Section by its id. */
export function useValueNames() {
  const { t } = useTranslation();
  const sectionName = useSectionNames();
  return (kind: DecisionKind, value: string): string => {
    if (kind === 'section') return sectionName(value);
    return kind === 'status'
      ? t(`membership:statuses.${Status.parse(value)}`)
      : t(`membership:categories.${Category.parse(value)}`);
  };
}
