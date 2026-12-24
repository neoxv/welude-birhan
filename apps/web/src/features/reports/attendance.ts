import { keepPreviousData, queryOptions } from '@tanstack/react-query';
import {
  AttendanceHistory,
  type AttendanceReport,
  AttendanceSummary,
  PeopleAttendanceList,
  PeopleAttendanceQuery,
  ReportedPrograms,
  SchoolAttendance,
  SessionAttendanceList,
  type SessionAttendanceQuery,
} from '@wbssms/shared/attendance-reports';
import { type Calendar, enteredAs, IsoDate, periodOf } from '@wbssms/shared/calendar';
import { useSearchParams } from 'react-router';
import { z } from 'zod';
import { request } from '../../api.ts';
import { useDates } from '../../dates.ts';

const attendanceKey = ['reports', 'attendance'];

// A request counts as something that the user does, and these would otherwise happen by themselves.
const onlyWhenAsked = {
  refetchOnWindowFocus: false,
  refetchOnReconnect: false,
  placeholderData: keepPreviousData,
} as const;

export const reportedProgramsQuery = queryOptions({
  queryKey: [...attendanceKey, 'programs'],
  queryFn: () => request(ReportedPrograms, 'GET', '/reports/attendance/programs'),
});

export const attendanceSummaryQuery = (asked: AttendanceReport) =>
  queryOptions({
    queryKey: [...attendanceKey, 'summary', asked],
    queryFn: () => request(AttendanceSummary, 'POST', '/reports/attendance/summary', asked),
    ...onlyWhenAsked,
  });

export const sessionAttendanceQuery = (asked: SessionAttendanceQuery) =>
  queryOptions({
    queryKey: [...attendanceKey, 'sessions', asked],
    queryFn: () => request(SessionAttendanceList, 'POST', '/reports/attendance/sessions', asked),
    ...onlyWhenAsked,
  });

export const peopleAttendanceQuery = (asked: PeopleAttendanceQuery) =>
  queryOptions({
    queryKey: [...attendanceKey, 'people', asked],
    queryFn: () => request(PeopleAttendanceList, 'POST', '/reports/attendance/people', asked),
    ...onlyWhenAsked,
  });

export const historyQuery = (personId: string, { from, to }: Period, page: number) =>
  queryOptions({
    queryKey: [...attendanceKey, 'history', personId, from, to, page],
    queryFn: () => {
      const asked = new URLSearchParams({ from, to, page: String(page) });
      return request(AttendanceHistory, 'GET', `/attendance/people/${personId}?${asked}`);
    },
    ...onlyWhenAsked,
  });

export const schoolAttendanceQuery = (year: number) =>
  queryOptions({
    queryKey: [...attendanceKey, 'school', year],
    queryFn: () => request(SchoolAttendance, 'GET', `/reports/school/attendance?year=${year}`),
    ...onlyWhenAsked,
  });

/** Both days are included. */
export interface Period {
  from: IsoDate;
  to: IsoDate;
}

const List = z.enum(['people', 'sessions']);
const asked = PeopleAttendanceQuery.shape;

/**
 * What the address asks for. Whatever makes no sense in it is left out. Without a period it is the
 * month or the year in which today is, up to today.
 */
export function useAttendanceAddress(usual: 'month' | 'year') {
  const [parameters] = useSearchParams();
  const { calendar, today } = useDates();
  const text = (name: string) => parameters.get(name) ?? undefined;
  const number = (name: string) =>
    parameters.has(name) ? Number(parameters.get(name)) : undefined;
  const from = IsoDate.safeParse(text('from')).data;
  const to = IsoDate.safeParse(text('to')).data;
  const { year, month } = partsOf(calendar, today);

  return {
    period:
      from && to && from <= to && to <= today
        ? { from, to }
        : {
            from: periodOf(calendar, year, usual === 'month' ? month : undefined).first,
            to: today,
          },
    filters: {
      programId: asked.programId.safeParse(text('programId')).data,
      sectionId: asked.sectionId.safeParse(text('sectionId')).data,
    },
    missedInARow: asked.missedInARow.safeParse(number('missedInARow')).data,
    order: asked.order.safeParse(text('order')).data ?? 'name',
    list: List.safeParse(text('list')).data ?? 'people',
    page: asked.page.safeParse(number('page')).data ?? 1,
    /** The address with other choices, on the first page unless they name one. */
    changed: (changes: Record<string, string | number | undefined>) => {
      const next = new URLSearchParams(parameters);
      next.delete('page');
      for (const [name, value] of Object.entries(changes)) {
        if (value === undefined || value === '') next.delete(name);
        else next.set(name, String(value));
      }
      return `?${next}`;
    },
  };
}

/** The year and the month in which a day is. */
export function partsOf(calendar: Calendar, day: IsoDate): { year: number; month: number } {
  const entered = enteredAs({ date: day, precision: 'day' }, calendar, day);
  if (entered.precision !== 'day') throw new Error('A full date is entered as one');
  return entered;
}

/** The month or the year that a period is, as far as it is over, or undefined if it is neither. */
export function calendarPeriodOf(
  calendar: Calendar,
  { from, to }: Period,
  today: IsoDate,
): { year: number; month?: number } | undefined {
  const { year, month } = partsOf(calendar, from);
  const isPeriod = (candidate?: number) => {
    const { first, last } = periodOf(calendar, year, candidate);
    return from === first && to === (last < today ? last : today);
  };
  if (isPeriod(month)) return { year, month };
  return isPeriod() ? { year } : undefined;
}
