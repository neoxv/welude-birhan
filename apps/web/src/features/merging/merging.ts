import { queryOptions } from '@tanstack/react-query';
import { DuplicatePairs, MergeComparison, type MergePeriod } from '@wbssms/shared/merging';
import { useTranslation } from 'react-i18next';
import { request } from '../../api.ts';
import { useDates } from '../../dates.ts';
import { useValueNames } from '../membership/membership.ts';
import { peopleKey } from '../people/people.ts';

export const pairsQuery = queryOptions({
  queryKey: [...peopleKey, 'duplicate-pairs'],
  queryFn: () => request(DuplicatePairs, 'GET', '/duplicate-pairs'),
});

export const comparisonKey = [...peopleKey, 'comparison'];

export const comparisonQuery = (one: string, other: string) =>
  queryOptions({
    queryKey: [...comparisonKey, one, other],
    queryFn: () =>
      request(
        MergeComparison,
        'GET',
        `/duplicate-pairs/comparison?${new URLSearchParams({ one, other })}`,
      ),
    // Each request for a child is logged as a view, and an old answer must not be decided about.
    refetchOnWindowFocus: false,
    gcTime: 0,
  });

/** Puts a time with one Status, Category or Section into words. */
export function useShownPeriod(): (period: MergePeriod) => string {
  const { t } = useTranslation();
  const { showDate } = useDates();
  const valueName = useValueNames();
  return ({ kind, value, startsOn, endsOn }) => {
    const standing = valueName(kind, value);
    return endsOn
      ? t('membership:sinceUntil', { standing, from: showDate(startsOn), to: showDate(endsOn) })
      : t('membership:since', { standing, date: showDate(startsOn) });
  };
}
