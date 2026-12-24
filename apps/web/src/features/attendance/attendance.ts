import { queryOptions } from '@tanstack/react-query';
import {
  type Attendee,
  FoundPeople,
  type Program,
  Programs,
  SessionDetails,
  SessionPeople,
  type Session,
  Sessions,
} from '@wbssms/shared/attendance';
import { daysAfter, type IsoDate } from '@wbssms/shared/calendar';
import { useTranslation } from 'react-i18next';
import { request } from '../../api.ts';
import { useSectionNames } from '../people/people.ts';

const attendanceKey = ['attendance'];
export const programsKey = [...attendanceKey, 'programs'];
/** Everything about Sessions, which is read again after any change to one. */
export const sessionsKey = [...attendanceKey, 'sessions'];

/** How often the page of an open Session asks who has come since. */
const OFTEN = 5_000;

export const programsQuery = queryOptions({
  queryKey: programsKey,
  queryFn: () => request(Programs, 'GET', '/attendance/programs'),
});

/** The Sessions of the week that begins on this Monday. */
export const weekQuery = (monday: IsoDate) =>
  queryOptions({
    queryKey: [...sessionsKey, 'week', monday],
    queryFn: () =>
      request(Sessions, 'GET', `/attendance/sessions?from=${monday}&to=${daysAfter(monday, 6)}`),
  });

/** Those of any day that were opened and never closed, after attendance could be taken. */
export const leftOpenQuery = queryOptions({
  queryKey: [...sessionsKey, 'left open'],
  queryFn: () => request(Sessions, 'GET', '/attendance/left-open-sessions'),
});

export const sessionQuery = (id: string) =>
  queryOptions({
    queryKey: [...sessionsKey, 'session', id],
    queryFn: () => request(SessionDetails, 'GET', `/attendance/sessions/${encodeURIComponent(id)}`),
    refetchInterval: OFTEN,
  });

export const sessionPeopleQuery = (id: string) =>
  queryOptions({
    queryKey: [...sessionsKey, 'people', id],
    queryFn: () =>
      request(SessionPeople, 'GET', `/attendance/sessions/${encodeURIComponent(id)}/people`),
    refetchInterval: OFTEN,
  });

/** Whether people can be checked in now. */
export const takesAttendance = ({ state, attendance }: SessionDetails) =>
  state === 'open' && attendance.timing === 'during';

export const searchByName = (sessionId: string, name: string) =>
  request(FoundPeople, 'POST', `/attendance/sessions/${sessionId}/name-search`, { name });

/** Says for whom a Program is: everyone, or the names of its Sections. */
export function useAudience(): (program: Pick<Program, 'sectionIds'>) => string {
  const { t, i18n } = useTranslation();
  const sectionName = useSectionNames();
  return ({ sectionIds }) =>
    sectionIds
      ? new Intl.ListFormat(i18n.language).format(sectionIds.map(sectionName))
      : t('attendance:programs.open');
}

/** Tells people of the same name apart: the Member Number and the Section. */
export function useAbout(): (person: Attendee) => string {
  const { t } = useTranslation();
  const sectionName = useSectionNames();
  return ({ memberNumber, sectionId }) =>
    t('attendance:checkIn.about', {
      number: memberNumber ?? t('people:learner'),
      section: sectionId ? sectionName(sectionId) : t('people:section.none'),
    });
}

/** Says what state a Session is in, and whether something was forgotten: to open it, or to close it. */
export function useStateNames(): (session: Pick<Session, 'state' | 'attendance'>) => string {
  const { t } = useTranslation();
  return ({ state, attendance: { timing } }) => {
    if (timing === 'after' && state === 'scheduled') return t('attendance:states.neverOpened');
    if (timing === 'after' && state === 'open') return t('attendance:states.leftOpen');
    return t(`attendance:states.${state}`);
  };
}
