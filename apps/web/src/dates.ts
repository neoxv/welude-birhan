import {
  type Calendar,
  formatDate,
  type IsoDate,
  type RecordedDate,
  dateInAddisAbaba,
  timeInAddisAbaba,
} from '@wbssms/shared/calendar';
import { useTranslation } from 'react-i18next';
import { useSession } from './features/identity/session.ts';

interface Dates {
  /** The calendar the user has chosen. */
  calendar: Calendar;
  /** The date at the school, by the server's clock. */
  today: IsoDate;
  /** Puts a date in the user's calendar and language, and says so if it is approximate. */
  showDate: (value: IsoDate | RecordedDate) => string;
  /** The date and time at the school of a moment such as `2026-12-20T09:00:00.000Z`. */
  showMoment: (instant: string) => string;
  /** Only the time at the school, such as `12:00`, where the day is clear. */
  showTime: (instant: string) => string;
}

/** Everything a page needs to show dates. Works on every page inside the shell. */
export function useDates(): Dates {
  const { t } = useTranslation();
  const { today, user } = useSession();
  const { calendar } = user.preferences;
  const showDate: Dates['showDate'] = (value) => formatDate(value, calendar, t);
  const showMoment = (instant: string) => {
    const moment = new Date(instant);
    return t('calendar:moment', {
      date: showDate(dateInAddisAbaba(moment)),
      time: timeInAddisAbaba(moment),
    });
  };
  const showTime = (instant: string) => timeInAddisAbaba(new Date(instant));
  return { calendar, today, showDate, showMoment, showTime };
}
