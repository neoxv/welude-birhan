import {
  type Calendar,
  formatDate,
  type IsoDate,
  type RecordedDate,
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
}

/** Everything a page needs to show dates. Works on every page inside the shell. */
export function useDates(): Dates {
  const { t } = useTranslation();
  const { today, user } = useSession();
  const { calendar } = user.preferences;
  return { calendar, today, showDate: (value) => formatDate(value, calendar, t) };
}
