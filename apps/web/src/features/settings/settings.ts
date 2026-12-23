import {
  infiniteQueryOptions,
  queryOptions,
  useMutation,
  useQueryClient,
} from '@tanstack/react-query';
import {
  AgeBandSets,
  MemberNumberFormat,
  SettingHistory,
  Thresholds,
  Units,
} from '@wbssms/shared/settings';
import { request } from '../../api.ts';
import { settingsKey } from '../../school.ts';

export const ageBandSetsQuery = queryOptions({
  queryKey: [...settingsKey, 'age-bands'],
  queryFn: () => request(AgeBandSets, 'GET', '/sections/age-bands'),
});

export const unitsQuery = queryOptions({
  queryKey: [...settingsKey, 'units'],
  queryFn: () => request(Units, 'GET', '/organization/units'),
});

export const thresholdsQuery = queryOptions({
  queryKey: [...settingsKey, 'thresholds'],
  queryFn: () => request(Thresholds, 'GET', '/settings/thresholds'),
});

export const numberFormatQuery = queryOptions({
  queryKey: [...settingsKey, 'member-number-format'],
  queryFn: () => request(MemberNumberFormat, 'GET', '/settings/member-number-format'),
});

export const historyQuery = infiniteQueryOptions({
  queryKey: [...settingsKey, 'history'],
  queryFn: ({ pageParam }) =>
    request(SettingHistory, 'GET', `/settings/history${pageParam ? `?before=${pageParam}` : ''}`),
  initialPageParam: null as number | null,
  getNextPageParam: ({ next }) => next,
});

/** A change to the settings, after which everything shown about them is read again. */
export function useSettingsChange<Input, Output>(change: (input: Input) => Promise<Output>) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: change,
    onSuccess: () => queryClient.invalidateQueries({ queryKey: settingsKey }),
  });
}
