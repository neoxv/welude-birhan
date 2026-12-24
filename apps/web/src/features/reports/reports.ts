import { keepPreviousData, queryOptions, useMutation } from '@tanstack/react-query';
import { IsoDate } from '@wbssms/shared/calendar';
import type { PeopleSearch } from '@wbssms/shared/people-search';
import {
  MemberList,
  type MemberListQuery,
  type MemberReport,
  MemberSummary,
} from '@wbssms/shared/reports';
import { useSearchParams } from 'react-router';
import { request, saveFile } from '../../api.ts';
import { useDates } from '../../dates.ts';
import { addressOf } from '../people/search/people-search.ts';

const reportsKey = ['reports'];

// A request with a search counts as something that the user does, and these two happen by themselves.
const onlyWhenAsked = { refetchOnWindowFocus: false, refetchOnReconnect: false } as const;

export const listQuery = (asked: MemberListQuery) =>
  queryOptions({
    queryKey: [...reportsKey, 'list', asked],
    queryFn: () => request(MemberList, 'POST', '/reports/members/list', asked),
    placeholderData: keepPreviousData,
    ...onlyWhenAsked,
  });

export const summaryQuery = (asked: MemberReport) =>
  queryOptions({
    queryKey: [...reportsKey, 'summary', asked],
    queryFn: () => request(MemberSummary, 'POST', '/reports/members/summary', asked),
    placeholderData: keepPreviousData,
    ...onlyWhenAsked,
  });

export const schoolTotalsQuery = (day: IsoDate) =>
  queryOptions({
    queryKey: [...reportsKey, 'school', day],
    queryFn: () => request(MemberSummary, 'GET', `/reports/school/totals?day=${day}`),
    placeholderData: keepPreviousData,
  });

/** A report to save: the path of its route, and what is asked for. */
export interface FileToSave {
  path: `/reports/${string}/file`;
  asked: object;
}

export const useSaveReport = () =>
  useMutation({
    mutationFn: ({ path, asked }: FileToSave) => saveFile('POST', path, asked),
  });

/** The day that the address holds, which is today without one. A day to come has no report. */
export function useDayInAddress(): IsoDate {
  const { today } = useDates();
  const [parameters] = useSearchParams();
  const { data } = IsoDate.safeParse(parameters.get('day'));
  return data && data < today ? data : today;
}

/** The address of the report on Members and Learners, which keeps a typed text as the register does. */
export const memberReportAddress = (search: PeopleSearch, day: IsoDate | undefined, page = 1) =>
  addressOf(search, page, { pathname: '/reports/members', ...(day && { more: { day } }) });
