import { dateInAddisAbaba, daysAfter, type IsoDate, startOfDay } from '@wbssms/shared/calendar';

/**
 * The last day on which a closed Session can be corrected: the day at the school on which it was
 * closed, and then this many whole days more. It is locked from the next midnight on. Nothing is
 * stored, so a change of the setting applies at once, also to Sessions closed before.
 */
export const lastDayToCorrect = (closedAt: Date, lockingDays: number): IsoDate =>
  daysAfter(dateInAddisAbaba(closedAt), lockingDays);

/** The same for a query: today, a Session is locked if it was closed before this moment. */
export const lockedIfClosedBefore = (today: IsoDate, lockingDays: number): Date =>
  startOfDay(daysAfter(today, -lockingDays));
