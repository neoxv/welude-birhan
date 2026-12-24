import {
  dateInAddisAbaba,
  daysAfter,
  type IsoDate,
  startOfDay,
  toEthiopian,
  toGregorian,
} from '@wbssms/shared/calendar';

/**
 * The last day on which the attendance of a Session can be entered from a paper list or corrected:
 * its own day at the school, and then this many whole days more, whenever it is closed. From the next
 * midnight on it is too late. For a Session that is not closed yet, the setting of today counts. At
 * the closing the answer is stored with the Session, so a later change of the setting applies only to
 * Sessions that are closed after it.
 */
export const lastDayToChange = (startsAt: Date, lockingDays: number): IsoDate =>
  daysAfter(dateInAddisAbaba(startsAt), lockingDays);

/** The same for a query on Sessions that are not closed: today, it is too late for those that began before this moment. */
export const tooLateIfBegunBefore = (today: IsoDate, lockingDays: number): Date =>
  startOfDay(daysAfter(today, -lockingDays));

/**
 * The first day of the Ethiopian month to which a day belongs, by which `school_month` knows it. The
 * days of Pagume belong to Nehase. Once a month is stored for Auditors, nothing about the attendance
 * of its Sessions changes, whatever the setting says.
 */
export function monthOf(day: IsoDate): IsoDate {
  const { year, month } = toEthiopian(day);
  return toGregorian({ year, month: Math.min(month, 12), day: 1 });
}
