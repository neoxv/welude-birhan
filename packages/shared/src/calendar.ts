/**
 * The calendar service: the only place that knows how the Ethiopian calendar works. The API and the
 * web application both use it. A date is Gregorian text, `2026-10-27`, wherever it is stored or sent;
 * people see and type it in the calendar of their choice. Works with whole days only, so no time
 * zone can move a date.
 */
import { z } from 'zod';

export const Calendar = z.enum(['ethiopian', 'gregorian']);
export type Calendar = z.infer<typeof Calendar>;

/** The years a user may type. Anything else is a slip, such as `19` for 2019. */
export const yearRange = { first: 1900, last: 2200 };

/** A Gregorian date such as `2026-10-27`, in a year that a user may type in either calendar. */
export const IsoDate = z.iso.date().refine(
  // The Ethiopian year is seven or eight behind.
  (date) => date >= `${yearRange.first}-01-01` && date <= `${yearRange.last + 8}-12-31`,
  'must be in a possible year',
);
export type IsoDate = z.infer<typeof IsoDate>;

/** How exactly a date is known. Everything but `day` is approximate. */
export const Precision = z.enum(['day', 'month', 'year', 'age']);
export type Precision = z.infer<typeof Precision>;

/** A date that may be known only roughly, as it is stored and sent. `date` is then an estimate. */
export const RecordedDate = z.object({ date: IsoDate, precision: Precision });
export type RecordedDate = z.infer<typeof RecordedDate>;

/** What someone typed, in the calendar they typed it in. */
export type EnteredDate = { calendar: Calendar } & (
  | ({ precision: 'day' } & DayInCalendar)
  | { precision: 'month'; year: number; month: number }
  | { precision: 'year'; year: number }
  | { precision: 'age'; age: number }
);

export interface DayInCalendar {
  year: number;
  /** From 1. The Ethiopian calendar has 13 months. */
  month: number;
  day: number;
}

export function toEthiopian(date: IsoDate): DayInCalendar {
  const days = dayNumberOf(date) - FIRST_ETHIOPIAN_DAY;
  const cycle = Math.floor(days / DAYS_IN_FOUR_YEARS);
  const dayOfCycle = days - cycle * DAYS_IN_FOUR_YEARS;
  // The third of the four years is the long one, so its last day would otherwise count as a fourth.
  const yearOfCycle = Math.floor((dayOfCycle - Math.floor(dayOfCycle / 1095)) / 365);
  const dayOfYear = dayOfCycle - yearOfCycle * 365 - (yearOfCycle === 3 ? 1 : 0);
  return {
    year: cycle * 4 + yearOfCycle + 1,
    month: Math.floor(dayOfYear / 30) + 1,
    day: (dayOfYear % 30) + 1,
  };
}

/** Throws a RangeError if the calendar has no such day, for example 6 Pagume in an ordinary year. */
export function toGregorian({ year, month, day }: DayInCalendar): IsoDate {
  if (
    ![year, month, day].every(Number.isInteger) ||
    day < 1 ||
    day > daysInMonth('ethiopian', year, month)
  ) {
    throw new RangeError(`No such Ethiopian date: ${year}-${month}-${day}`);
  }
  const daysOfEarlierYears = 365 * (year - 1) + Math.floor(year / 4);
  return dateOf(FIRST_ETHIOPIAN_DAY + daysOfEarlierYears + 30 * (month - 1) + day - 1);
}

/** The date at the school. Ethiopia is three hours ahead of UTC all year. */
export function dateInAddisAbaba(instant: Date): IsoDate {
  return new Date(instant.getTime() + 3 * 3_600_000).toISOString().slice(0, 10);
}

/** The moment a day begins at the school. */
export function startOfDay(date: IsoDate): Date {
  return new Date(dayNumberOf(date) * MILLISECONDS_IN_A_DAY - 3 * 3_600_000);
}

/** The time of day at the school, on the 24-hour clock: `08:21`. */
export function timeInAddisAbaba(instant: Date): string {
  return new Date(instant.getTime() + 3 * 3_600_000).toISOString().slice(11, 16);
}

/** The moment of a time such as `09:30`, on the 24-hour clock, on a day at the school. */
export function momentAt(date: IsoDate, time: string): Date {
  const [hours = NaN, minutes = NaN] = time.split(':').map(Number);
  return new Date(startOfDay(date).getTime() + (hours * 60 + minutes) * 60_000);
}

/** The date this many days later, or earlier for a negative number. */
export const daysAfter = (date: IsoDate, days: number): IsoDate => dateOf(dayNumberOf(date) + days);

/** The Monday of the week that ends with the next Sunday. */
export function startOfWeek(date: IsoDate): IsoDate {
  // Day 0, 1 January 1970, was a Thursday.
  const daysSinceMonday = (((dayNumberOf(date) + 3) % 7) + 7) % 7;
  return daysAfter(date, -daysSinceMonday);
}

/** Completed years, counted by Ethiopian birthdays. */
export function ageOn(birthDate: IsoDate, on: IsoDate): number {
  if (on < birthDate) throw new RangeError(`${on} is before the birth on ${birthDate}`);
  const born = toEthiopian(birthDate);
  const now = toEthiopian(on);
  const isBeforeBirthday =
    now.month < born.month || (now.month === born.month && now.day < born.day);
  return now.year - born.year - (isBeforeBirthday ? 1 : 0);
}

/**
 * The same Ethiopian day some years earlier. Someone has completed 18 years on a day exactly when
 * their birth date is not after `yearsBefore(day, 18)`, which is how to filter by age in a query.
 */
export function yearsBefore(date: IsoDate, years: number): IsoDate {
  const { year, month, day } = toEthiopian(date);
  const earlier = year - years;
  return toGregorian({
    year: earlier,
    month,
    day: Math.min(day, daysInMonth('ethiopian', earlier, month)),
  });
}

/**
 * The same Ethiopian day some months later, for a term such as three months. A year has twelve of
 * them: the few days of Pagume count as the end of the month before.
 */
export function monthsAfter(date: IsoDate, months: number): IsoDate {
  const { year, month, day } = toEthiopian(date);
  const isPagume = month === 13;
  const later = year * 12 + (isPagume ? 12 : month) - 1 + months;
  return toGregorian({
    year: Math.floor(later / 12),
    month: (later % 12) + 1,
    day: isPagume ? 30 : day,
  });
}

/** How many days later the second is. */
export const daysBetween = (first: IsoDate, second: IsoDate): number =>
  dayNumberOf(second) - dayNumberOf(first);

export const isApproximate = ({ precision }: RecordedDate): boolean => precision !== 'day';

/**
 * Why a typed date cannot be right, or undefined if it can. The reason in the user's language is at
 * `calendar:errors.<problem>`, which `daysInMonth` and `yearRange` complete.
 */
export function problemWith(entered: EnteredDate) {
  if (entered.precision === 'age') {
    return isWithin(entered.age, 0, 120) ? undefined : 'age_out_of_range';
  }
  const { calendar, precision, year } = entered;
  if (!isWithin(year, yearRange.first, yearRange.last)) return 'year_out_of_range';
  if (precision === 'year') return undefined;
  if (!isWithin(entered.month, 1, monthsIn(calendar))) return 'no_such_month';
  if (precision === 'month') return undefined;
  const days = daysInMonth(calendar, year, entered.month);
  return isWithin(entered.day, 1, days) ? undefined : 'no_such_day';
}

/** Turns what was typed into what is stored. Throws a RangeError if `problemWith` finds a problem. */
export function recordDate(entered: EnteredDate, today: IsoDate): RecordedDate {
  const problem = problemWith(entered);
  if (problem) throw new RangeError(`${problem}: ${JSON.stringify(entered)}`);
  return { date: estimate(entered, today), precision: entered.precision };
}

/** The middle of the time that the typed date leaves open. */
function estimate(entered: EnteredDate, today: IsoDate): IsoDate {
  const { calendar } = entered;
  switch (entered.precision) {
    case 'day':
      return fromCalendar(calendar, entered);
    case 'month': {
      const isPagume = calendar === 'ethiopian' && entered.month === 13;
      return fromCalendar(calendar, { ...entered, day: isPagume ? 3 : 15 });
    }
    case 'year':
      return fromCalendar(calendar, { ...entered, month: 7, day: 1 });
    case 'age':
      // Someone who is 20 turned 20 between a day and a year ago: on average half a year.
      return dateOf(dayNumberOf(yearsBefore(today, entered.age)) - HALF_A_YEAR);
  }
}

/**
 * A birth date as it may be stored today, or undefined if it lies wholly in the future. For someone
 * born this year or this month, the estimate can fall after today; then it becomes today, and stays
 * approximate. `ageOn` refuses a birth in the future, so do this before asking for an age.
 */
export function recordBirth(recorded: RecordedDate, today: IsoDate): RecordedDate | undefined {
  if (recorded.date <= today) return recorded;
  if (spanOf(recorded).first > today) return undefined;
  return { date: today, precision: recorded.precision };
}

/**
 * Whether someone counts as a child, which is until they are certainly 18: with an approximate birth
 * date, until the last birthday it leaves open. For everything that protects children. Someone without
 * a birth date is on record only for another person, such as a guardian, and is taken for an adult.
 */
export const isMinor = (birthDate: RecordedDate | null, on: IsoDate): boolean =>
  birthDate !== null && spanOf(birthDate).last > yearsBefore(on, 18);

/**
 * When someone turns 18: the first and the last day that the birth date leaves open, which are the
 * same if it is exact. They are a child until the last one.
 */
export function turns18(birthDate: RecordedDate): { earliest: IsoDate; latest: IsoDate } {
  const { first, last } = spanOf(birthDate);
  return { earliest: birthday(first, 18), latest: birthday(last, 18) };
}

/**
 * For a query: whoever may be 18 on this day is recorded as born on or before this one. It finds
 * some who are not, so ask `turns18` about each.
 */
export const mayBe18BornBy = (on: IsoDate): IsoDate => daysAfter(yearsBefore(on, 18), HALF_A_YEAR);

/** The day on which someone completes this many years. After 6 Pagume it is 1 Meskerem, if need be. */
function birthday(birthDate: IsoDate, age: number): IsoDate {
  const born = toEthiopian(birthDate);
  const year = born.year + age;
  return born.day > daysInMonth('ethiopian', year, born.month)
    ? toGregorian({ year: year + 1, month: 1, day: 1 })
    : toGregorian({ ...born, year });
}

/**
 * `isMinor` for a query: a minor is someone born on or after `from`. It depends on how the birth date
 * is known, so take the first of these whose precision is the same and whose `ending` the date has.
 */
export function minorsBornFrom(
  on: IsoDate,
): { precision: Precision; ending: string; from: IsoDate }[] {
  const dayNumber = dayNumberOf(yearsBefore(on, 18)) + 1;
  const day = dateOf(dayNumber);
  return [
    { precision: 'day', ending: '', from: day },
    { precision: 'age', ending: '', from: dateOf(dayNumber - HALF_A_YEAR) },
    ...(['month', 'year'] as const).flatMap((precision) => [
      {
        precision,
        ending: gregorianMiddle[precision],
        from: around(day, 'gregorian', precision).first,
      },
      { precision, ending: '', from: around(day, 'ethiopian', precision).first },
    ]),
  ];
}

/** The first and the last day that a recorded date may stand for. */
export function spanOf({ date, precision }: RecordedDate): { first: IsoDate; last: IsoDate } {
  if (precision === 'day') return { first: date, last: date };
  if (precision === 'age') {
    return { first: daysAfter(date, -HALF_A_YEAR), last: daysAfter(date, HALF_A_YEAR) };
  }
  const isGregorian = date.endsWith(gregorianMiddle[precision]);
  return around(date, isGregorian ? 'gregorian' : 'ethiopian', precision);
}

/**
 * How the estimate for a Gregorian month or year ends. It tells which calendar a date was typed in,
 * because the middles of the two never fall on the same day.
 */
const gregorianMiddle = { month: '-15', year: '-07-01' };

/** The first and the last day of the month or year that a day is in. */
function around(date: IsoDate, calendar: Calendar, precision: 'month' | 'year') {
  const { year, month } = toCalendar(calendar, date);
  return periodOf(calendar, year, precision === 'month' ? month : undefined);
}

/** The first and the last day of a month, or of a whole year if no month is given. */
export function periodOf(
  calendar: Calendar,
  year: number,
  month?: number,
): { first: IsoDate; last: IsoDate } {
  const lastMonth = month ?? monthsIn(calendar);
  const lastDay = daysInMonth(calendar, year, lastMonth);
  return {
    first: fromCalendar(calendar, { year, month: month ?? 1, day: 1 }),
    last: fromCalendar(calendar, { year, month: lastMonth, day: lastDay }),
  };
}

/** The reverse of `recordDate`: what to show in a field when a stored date is changed. */
export function enteredAs(
  { date, precision }: RecordedDate,
  calendar: Calendar,
  today: IsoDate,
): EnteredDate {
  const { year, month, day } = toCalendar(calendar, date);
  switch (precision) {
    case 'day':
      return { calendar, precision, year, month, day };
    case 'month':
      return { calendar, precision, year, month };
    case 'year':
      return { calendar, precision, year };
    case 'age':
      return { calendar, precision, age: ageOn(date, today) };
  }
}

/** Reads a text of `calendar.json`: the `t` of i18next, in the browser or in the API. */
export type ReadText = (key: string, values: Record<string, string | number>) => string;

/** The one way to show a date. A date that is not known to the day says that it is approximate. */
export function formatDate(value: IsoDate | RecordedDate, calendar: Calendar, t: ReadText): string {
  const recorded: RecordedDate =
    typeof value === 'string' ? { date: value, precision: 'day' } : value;
  const { date, precision } = recorded;
  const { year, month, day } = toCalendar(calendar, date);
  const shown = t(`calendar:${calendar}.${precision === 'age' ? 'year' : precision}`, {
    year,
    month: t(`calendar:${calendar}.months.${month}`, {}),
    day,
  });
  return isApproximate(recorded) ? t('calendar:approximate', { date: shown }) : shown;
}

export const monthsIn = (calendar: Calendar): number => (calendar === 'ethiopian' ? 13 : 12);

/**
 * Ethiopian: twelve months of 30 days, then Pagume with 5, or 6 in the year before a Gregorian leap
 * year. Zero for a month that does not exist.
 */
export function daysInMonth(calendar: Calendar, year: number, month: number): number {
  if (!isWithin(month, 1, monthsIn(calendar))) return 0;
  // Day 0 of the next month is the last day of this one.
  if (calendar === 'gregorian') return new Date(Date.UTC(year, month, 0)).getUTCDate();
  if (month < 13) return 30;
  return year % 4 === 3 ? 6 : 5;
}

function toCalendar(calendar: Calendar, date: IsoDate): DayInCalendar {
  if (calendar === 'ethiopian') return toEthiopian(date);
  const [year = 0, month = 0, day = 0] = date.split('-').map(Number);
  return { year, month, day };
}

function fromCalendar(calendar: Calendar, day: DayInCalendar): IsoDate {
  if (calendar === 'ethiopian') return toGregorian(day);
  return dateOf(Date.UTC(day.year, day.month - 1, day.day) / MILLISECONDS_IN_A_DAY);
}

const isWithin = (value: number, first: number, last: number): boolean =>
  Number.isInteger(value) && value >= first && value <= last;

const MILLISECONDS_IN_A_DAY = 86_400_000;
const HALF_A_YEAR = 182;
const DAYS_IN_FOUR_YEARS = 4 * 365 + 1;
/** 1 Meskerem of the year 1, counted in days from 1 January 1970. */
const FIRST_ETHIOPIAN_DAY = -716_367;

function dayNumberOf(date: IsoDate): number {
  const days = Date.parse(`${date}T00:00:00Z`) / MILLISECONDS_IN_A_DAY;
  // JavaScript reads 2027-02-29 as 1 March; only a date that exists comes back unchanged.
  if (Number.isNaN(days) || dateOf(days) !== date) throw new RangeError(`No such date: ${date}`);
  return days;
}

function dateOf(dayNumber: number): IsoDate {
  return new Date(dayNumber * MILLISECONDS_IN_A_DAY).toISOString().slice(0, 10);
}
