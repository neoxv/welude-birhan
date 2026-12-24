import i18next from 'i18next';
import { describe, expect, test } from 'vitest';
import amharic from '../locales/am/calendar.json' with { type: 'json' };
import english from '../locales/en/calendar.json' with { type: 'json' };
import {
  ageOn,
  dateInAddisAbaba,
  daysAfter,
  daysBetween,
  type EnteredDate,
  enteredAs,
  formatDate,
  IsoDate,
  isMinor,
  mayBe18BornBy,
  momentAt,
  monthsAfter,
  periodOf,
  problemWith,
  recordBirth,
  recordDate,
  startOfDay,
  startOfWeek,
  timeInAddisAbaba,
  toEthiopian,
  toGregorian,
  turns18,
  yearsBefore,
} from './calendar.ts';

/** Published pairs come first; the notes on each say what they are there to catch. */
const knownDates = [
  { ethiopian: [2019, 2, 17], gregorian: '2026-10-27', note: 'an ordinary day' },
  { ethiopian: [2019, 4, 14], gregorian: '2026-12-23', note: 'an ordinary day' },
  { ethiopian: [1992, 1, 1], gregorian: '1999-09-12', note: 'new year after a leap year' },
  { ethiopian: [1996, 1, 1], gregorian: '2003-09-12', note: 'new year after a leap year' },
  { ethiopian: [1998, 1, 1], gregorian: '2005-09-11', note: 'new year after an ordinary year' },
  { ethiopian: [2016, 1, 1], gregorian: '2023-09-12', note: 'new year after a leap year' },
  { ethiopian: [2017, 1, 1], gregorian: '2024-09-11', note: 'new year after an ordinary year' },
  { ethiopian: [2018, 1, 1], gregorian: '2025-09-11', note: 'new year after an ordinary year' },
  { ethiopian: [2019, 1, 1], gregorian: '2026-09-11', note: 'first day of a leap year' },
  { ethiopian: [2020, 1, 1], gregorian: '2027-09-12', note: 'new year after a leap year' },
  { ethiopian: [2016, 5, 11], gregorian: '2024-01-20', note: 'Timkat in a Gregorian leap year' },
  { ethiopian: [2019, 5, 11], gregorian: '2027-01-19', note: 'Timkat in an ordinary year' },
  { ethiopian: [2015, 13, 5], gregorian: '2023-09-10', note: 'fifth of Pagume in a leap year' },
  { ethiopian: [2015, 13, 6], gregorian: '2023-09-11', note: 'sixth of Pagume in a leap year' },
  { ethiopian: [2016, 13, 5], gregorian: '2024-09-10', note: 'last day of an ordinary year' },
  { ethiopian: [2018, 13, 5], gregorian: '2026-09-10', note: 'last day of an ordinary year' },
  { ethiopian: [2019, 13, 6], gregorian: '2027-09-11', note: 'last day of a leap year' },
  { ethiopian: [2020, 6, 21], gregorian: '2028-02-29', note: 'the Gregorian leap day' },
  { ethiopian: [2020, 6, 22], gregorian: '2028-03-01', note: 'the day after it' },
  { ethiopian: [1893, 1, 1], gregorian: '1900-09-11', note: '1900 was no Gregorian leap year' },
  { ethiopian: [2093, 1, 1], gregorian: '2100-09-12', note: 'nor will 2100 be' },
].map(({ ethiopian: [year = 0, month = 0, day = 0], ...rest }) => ({
  ...rest,
  ethiopian: { year, month, day },
}));

describe('converting between the calendars', () => {
  test.each(knownDates)('$gregorian: $note', ({ ethiopian, gregorian }) => {
    expect(toEthiopian(gregorian)).toEqual(ethiopian);
    expect(toGregorian(ethiopian)).toBe(gregorian);
  });

  test('agrees with the Unicode calendar on every day of four centuries', () => {
    const unicode = new Intl.DateTimeFormat('en-u-ca-ethiopic', {
      timeZone: 'UTC',
      year: 'numeric',
      month: 'numeric',
      day: 'numeric',
    });
    const different: string[] = [];
    let days = 0;
    for (let time = Date.UTC(1800, 0, 1); time <= Date.UTC(2200, 11, 31); time += 86_400_000) {
      const date = new Date(time).toISOString().slice(0, 10);
      const parts = unicode.formatToParts(time);
      const part = (type: string) => Number(parts.find((found) => found.type === type)?.value);
      const { year, month, day } = toEthiopian(date);
      const isSame = year === part('year') && month === part('month') && day === part('day');
      if (!isSame || toGregorian({ year, month, day }) !== date) different.push(date);
      days += 1;
    }
    expect(days).toBe(146_462);
    expect(different).toEqual([]);
  });

  test.each([
    { year: 2016, month: 13, day: 6 },
    { year: 2018, month: 13, day: 6 },
    { year: 2019, month: 13, day: 7 },
    { year: 2019, month: 14, day: 1 },
    { year: 2019, month: 0, day: 1 },
    { year: 2019, month: 1, day: 31 },
    { year: 2019, month: 1, day: 0 },
    { year: 2019, month: 1, day: 1.5 },
  ])('refuses the Ethiopian date $year-$month-$day, which does not exist', (date) => {
    expect(() => toGregorian(date)).toThrow(RangeError);
  });

  test.each(['2027-02-29', '2026-13-01', '2026-1-1', '27/10/2026', ''])(
    'refuses the Gregorian date "%s"',
    (date) => {
      expect(() => toEthiopian(date)).toThrow(RangeError);
    },
  );
});

test.each([
  ['2026-12-20T20:59:59Z', '2026-12-20'],
  ['2026-12-20T21:00:00Z', '2026-12-21'],
  ['2026-12-31T21:30:00Z', '2027-01-01'],
])('at %s the date in Addis Ababa is %s', (instant, date) => {
  expect(dateInAddisAbaba(new Date(instant))).toBe(date);
});

test('a day in Addis Ababa begins at 21:00 UTC on the day before, and its clock is 3 hours ahead', () => {
  expect(startOfDay('2027-01-01').toISOString()).toBe('2026-12-31T21:00:00.000Z');
  expect(timeInAddisAbaba(new Date('2026-12-31T21:00:00Z'))).toBe('00:00');
  expect(timeInAddisAbaba(new Date('2026-12-20T05:21:59Z'))).toBe('08:21');
});

test('a time on a day in Addis Ababa is a moment', () => {
  expect(momentAt('2027-01-01', '00:00').toISOString()).toBe('2026-12-31T21:00:00.000Z');
  expect(momentAt('2027-01-01', '09:30').toISOString()).toBe('2027-01-01T06:30:00.000Z');
  expect(momentAt('2027-01-01', '23:59').toISOString()).toBe('2027-01-01T20:59:00.000Z');
});

test('counting days goes on through the end of a month and of a year', () => {
  expect(daysAfter('2026-12-27', 7)).toBe('2027-01-03');
  expect(daysAfter('2028-02-28', 1)).toBe('2028-02-29');
  expect(daysAfter('2027-01-01', -1)).toBe('2026-12-31');
  expect(daysBetween('2028-02-28', '2028-03-01')).toBe(2);
  expect(daysBetween('2027-01-01', '2026-12-31')).toBe(-1);
});

test.each([
  { day: '2026-12-20', monday: '2026-12-14', note: 'a Sunday ends its week' },
  { day: '2026-12-21', monday: '2026-12-21', note: 'a Monday' },
  { day: '2027-01-01', monday: '2026-12-28', note: 'a Friday in the next year' },
  { day: '1969-12-31', monday: '1969-12-29', note: 'a Wednesday before 1970' },
])('the week of $day begins on $monday: $note', ({ day, monday }) => {
  expect(startOfWeek(day)).toBe(monday);
});

describe('age', () => {
  test.each([
    { born: '2008-12-24', on: '2026-12-23', age: 17, note: 'the day before the birthday' },
    { born: '2008-12-24', on: '2026-12-24', age: 18, note: 'the birthday, 15 Tahsas' },
    // Born on 1 Meskerem 2000. By the Gregorian birthday this would still be 17.
    { born: '2007-09-12', on: '2025-09-11', age: 18, note: '1 Meskerem 2018' },
    { born: '2011-09-11', on: '2029-09-10', age: 17, note: 'born 6 Pagume, on 5 Pagume' },
    { born: '2011-09-11', on: '2029-09-11', age: 18, note: 'born 6 Pagume, on 1 Meskerem' },
    { born: '2026-12-20', on: '2026-12-20', age: 0, note: 'the day of birth' },
  ])('born $born, on $on: $age ($note)', ({ born, on, age }) => {
    expect(ageOn(born, on)).toBe(age);
  });

  test('is refused for a day before the birth', () => {
    expect(() => ageOn('2026-12-21', '2026-12-20')).toThrow(RangeError);
  });
});

describe('the last day on which someone of a given age can have been born', () => {
  test.each([
    { on: '2026-12-24', years: 18, born: '2008-12-24', note: 'the same Ethiopian day' },
    { on: '2025-09-11', years: 18, born: '2007-09-12', note: 'another Gregorian day' },
    { on: '2027-09-11', years: 1, born: '2026-09-10', note: '6 Pagume becomes 5 Pagume' },
  ])('$years years before $on is $born ($note)', ({ on, years, born }) => {
    expect(yearsBefore(on, years)).toBe(born);
  });

  test('separates the ages on every day of four years', () => {
    const wrong: string[] = [];
    for (let time = Date.UTC(2026, 8, 1); time < Date.UTC(2030, 8, 30); time += 86_400_000) {
      const on = new Date(time).toISOString().slice(0, 10);
      const last = yearsBefore(on, 18);
      const dayAfter = new Date(Date.parse(last) + 86_400_000).toISOString().slice(0, 10);
      if (ageOn(last, on) !== 18 || ageOn(dayAfter, on) !== 17) wrong.push(on);
    }
    expect(wrong).toEqual([]);
  });
});

describe('recording a date as exactly as it is known', () => {
  const today = '2026-12-20';

  test.each<{ typed: EnteredDate; date: string; note: string }>([
    {
      typed: { calendar: 'ethiopian', precision: 'day', year: 2000, month: 1, day: 1 },
      date: '2007-09-12',
      note: 'the day itself',
    },
    {
      typed: { calendar: 'gregorian', precision: 'day', year: 2008, month: 2, day: 29 },
      date: '2008-02-29',
      note: 'the day itself',
    },
    {
      typed: { calendar: 'ethiopian', precision: 'month', year: 2019, month: 2 },
      date: '2026-10-25',
      note: '15 Tikimt',
    },
    {
      typed: { calendar: 'ethiopian', precision: 'month', year: 2018, month: 13 },
      date: '2026-09-08',
      note: '3 Pagume',
    },
    {
      typed: { calendar: 'gregorian', precision: 'month', year: 2008, month: 2 },
      date: '2008-02-15',
      note: 'the middle of February',
    },
    {
      typed: { calendar: 'ethiopian', precision: 'year', year: 2000 },
      date: '2008-03-10',
      note: '1 Megabit, the middle of the year',
    },
    {
      typed: { calendar: 'gregorian', precision: 'year', year: 2008 },
      date: '2008-07-01',
      note: 'the middle of the year',
    },
    {
      typed: { calendar: 'ethiopian', precision: 'age', age: 20 },
      date: '2006-06-21',
      note: 'half a year before the 20th birthday would be today',
    },
  ])('$typed.calendar $typed.precision: $note', ({ typed, date }) => {
    expect(problemWith(typed)).toBeUndefined();
    const recorded = recordDate(typed, today);

    expect(recorded).toEqual({ date, precision: typed.precision });
    expect(enteredAs(recorded, typed.calendar, today)).toEqual(typed);
  });

  test('someone entered with an estimated age has that age, whatever the day of the year', () => {
    const wrong: string[] = [];
    for (let time = Date.UTC(2026, 8, 11); time < Date.UTC(2028, 8, 11); time += 86_400_000) {
      const day = new Date(time).toISOString().slice(0, 10);
      const { date } = recordDate({ calendar: 'ethiopian', precision: 'age', age: 20 }, day);
      if (ageOn(date, day) !== 20) wrong.push(day);
    }
    expect(wrong).toEqual([]);
  });

  test.each<{ typed: EnteredDate; problem: string }>([
    {
      typed: { calendar: 'ethiopian', precision: 'day', year: 2018, month: 13, day: 6 },
      problem: 'no_such_day',
    },
    {
      typed: { calendar: 'gregorian', precision: 'day', year: 2027, month: 2, day: 29 },
      problem: 'no_such_day',
    },
    {
      typed: { calendar: 'gregorian', precision: 'month', year: 2026, month: 13 },
      problem: 'no_such_month',
    },
    {
      typed: { calendar: 'ethiopian', precision: 'day', year: 2019, month: 14, day: 1 },
      problem: 'no_such_month',
    },
    { typed: { calendar: 'ethiopian', precision: 'year', year: 19 }, problem: 'year_out_of_range' },
    {
      typed: { calendar: 'ethiopian', precision: 'year', year: 20190 },
      problem: 'year_out_of_range',
    },
    { typed: { calendar: 'ethiopian', precision: 'age', age: 121 }, problem: 'age_out_of_range' },
    { typed: { calendar: 'ethiopian', precision: 'age', age: 7.5 }, problem: 'age_out_of_range' },
  ])('$typed is refused: $problem', ({ typed, problem }) => {
    expect(problemWith(typed)).toBe(problem);
    expect(() => recordDate(typed, today)).toThrow(RangeError);
  });
});

describe('recording a birth date, which cannot be in the future', () => {
  const today = '2026-12-20'; // 11 Tahsas 2019
  const typed = (entered: EnteredDate) => recordBirth(recordDate(entered, today), today);
  const [ethiopian, gregorian] = ['ethiopian', 'gregorian'] as const;

  test.each<[string, EnteredDate, string]>([
    ['today', { calendar: ethiopian, precision: 'day', year: 2019, month: 4, day: 11 }, today],
    ['a past year', { calendar: ethiopian, precision: 'year', year: 2000 }, '2008-03-10'],
    ['last month', { calendar: ethiopian, precision: 'month', year: 2019, month: 3 }, '2026-11-24'],
    ['an age of 0', { calendar: ethiopian, precision: 'age', age: 0 }, '2026-06-21'],
  ])('%s stays as it is', (_, entered, date) => {
    expect(typed(entered)).toEqual({ date, precision: entered.precision });
  });

  test.each<[string, string, EnteredDate]>([
    ['this Ethiopian year', today, { calendar: ethiopian, precision: 'year', year: 2019 }],
    [
      'this Ethiopian month',
      today,
      { calendar: ethiopian, precision: 'month', year: 2019, month: 4 },
    ],
    [
      'a Gregorian year on its first day',
      '2027-01-01',
      { calendar: gregorian, precision: 'year', year: 2027 },
    ],
    [
      'a Gregorian month on its first day',
      '2027-02-01',
      { calendar: gregorian, precision: 'month', year: 2027, month: 2 },
    ],
    [
      'Pagume on its first day',
      '2027-09-06',
      { calendar: ethiopian, precision: 'month', year: 2019, month: 13 },
    ],
  ])('%s has begun, so an estimate after today becomes today', (_, day, entered) => {
    const recorded = recordDate(entered, day);
    expect(recorded.date > day).toBe(true);
    expect(recordBirth(recorded, day)).toEqual({ date: day, precision: entered.precision });
  });

  test.each<[string, string, EnteredDate]>([
    ['tomorrow', today, { calendar: ethiopian, precision: 'day', year: 2019, month: 4, day: 12 }],
    ['next month', today, { calendar: ethiopian, precision: 'month', year: 2019, month: 5 }],
    ['next Ethiopian year', today, { calendar: ethiopian, precision: 'year', year: 2020 }],
    // It lies in the Ethiopian year that has begun, but was not typed as that.
    ['next Gregorian year', '2026-12-31', { calendar: gregorian, precision: 'year', year: 2027 }],
    [
      'next Gregorian month',
      '2027-01-31',
      { calendar: gregorian, precision: 'month', year: 2027, month: 2 },
    ],
    [
      'a month on the day before it',
      '2026-12-09',
      { calendar: ethiopian, precision: 'month', year: 2019, month: 4 },
    ],
  ])('%s has not begun, so nobody can be born in it', (_, day, entered) => {
    expect(recordBirth(recordDate(entered, day), day)).toBeUndefined();
  });
});

describe('some months later', () => {
  const [year, tahsas, pagume] = [2019, 4, 13];
  // The five or six days of Pagume are not counted as a month: nobody means them by one.
  test.each([
    ['within a year', { year, month: tahsas, day: 11 }, 3, { year, month: 7, day: 11 }],
    ['half a year', { year, month: tahsas, day: 30 }, 6, { year, month: 10, day: 30 }],
    ['over Pagume', { year, month: 12, day: 15 }, 3, { year: 2020, month: 3, day: 15 }],
    ['into the first month', { year, month: 10, day: 1 }, 3, { year: 2020, month: 1, day: 1 }],
    ['into the last month', { year, month: 9, day: 5 }, 3, { year, month: 12, day: 5 }],
    ['from Pagume', { year, month: pagume, day: 5 }, 3, { year: 2020, month: 3, day: 30 }],
  ])('%s', (_, from, months, expected) => {
    expect(toEthiopian(monthsAfter(toGregorian(from), months))).toEqual(expected);
  });
});

describe('a child, until certainly 18', () => {
  const recordedOn = '2026-12-20'; // 11 Tahsas 2019
  const [ethiopian, gregorian] = ['ethiopian', 'gregorian'] as const;

  // The last possible birthday counts, whatever the estimate says.
  test.each<[string, EnteredDate, string]>([
    [
      'a day',
      { calendar: ethiopian, precision: 'day', year: 2001, month: 4, day: 12 },
      '2026-12-21',
    ],
    ['a month', { calendar: ethiopian, precision: 'month', year: 2001, month: 4 }, '2027-01-08'],
    ['Pagume', { calendar: ethiopian, precision: 'month', year: 2001, month: 13 }, '2027-09-10'],
    [
      'a Gregorian month',
      { calendar: gregorian, precision: 'month', year: 2009, month: 2 },
      '2027-02-28',
    ],
    ['a year', { calendar: ethiopian, precision: 'year', year: 2001 }, '2027-09-10'],
    ['a Gregorian year', { calendar: gregorian, precision: 'year', year: 2008 }, '2026-12-31'],
    // Someone who is 17 today may have turned 17 today.
    ['an estimated age', { calendar: ethiopian, precision: 'age', age: 17 }, '2027-12-21'],
  ])('known to %s', (_, entered, adultFrom) => {
    const birthDate = recordDate(entered, recordedOn);
    const dayBefore = new Date(Date.parse(adultFrom) - 86_400_000).toISOString().slice(0, 10);

    expect([isMinor(birthDate, dayBefore), isMinor(birthDate, adultFrom)]).toEqual([true, false]);
  });

  test('someone born this year is a child, although the year may end after today', () => {
    const born = recordDate({ calendar: ethiopian, precision: 'year', year: 2019 }, recordedOn);
    expect(isMinor(recordBirth(born, recordedOn)!, recordedOn)).toBe(true);
  });
});

describe('the day of turning 18', () => {
  const recordedOn = '2026-12-20'; // 11 Tahsas 2019
  const [ethiopian, gregorian] = ['ethiopian', 'gregorian'] as const;

  test.each<[string, EnteredDate, string, string]>([
    [
      'a day',
      { calendar: ethiopian, precision: 'day', year: 2001, month: 4, day: 11 },
      '2026-12-20',
      '2026-12-20',
    ],
    [
      // 2017 has no 6 Pagume, so the 18th year is complete on New Year's Day.
      'the last day of a long year',
      { calendar: ethiopian, precision: 'day', year: 1999, month: 13, day: 6 },
      '2025-09-11',
      '2025-09-11',
    ],
    [
      'a month',
      { calendar: ethiopian, precision: 'month', year: 2001, month: 4 },
      '2026-12-10',
      '2027-01-08',
    ],
    ['a year', { calendar: ethiopian, precision: 'year', year: 2001 }, '2026-09-11', '2027-09-10'],
    [
      'a Gregorian year',
      { calendar: gregorian, precision: 'year', year: 2008 },
      // 1 January 2008 was 22 Tahsas 2000, which returns a day earlier in the Gregorian calendar.
      '2025-12-31',
      '2026-12-31',
    ],
    [
      'an estimated age',
      // Someone who is 17 today turns 18 tomorrow at the earliest.
      { calendar: ethiopian, precision: 'age', age: 17 },
      '2026-12-21',
      '2027-12-21',
    ],
  ])('for someone whose birth is known to %s', (_, entered, earliest, latest) => {
    const birthDate = recordDate(entered, recordedOn);
    expect(turns18(birthDate)).toEqual({ earliest, latest });
    // A query can narrow the register down to those who may be 18 without missing anyone.
    expect(birthDate.date <= mayBe18BornBy(earliest)).toBe(true);
  });

  test('is the first on which someone has completed 18 years, whenever they were born', () => {
    for (let born = '2003-09-01'; born < '2012-01-01'; born = daysAfter(born, 1)) {
      const { latest } = turns18({ date: born, precision: 'day' });
      expect([ageOn(born, daysAfter(latest, -1)), ageOn(born, latest)], born).toEqual([17, 18]);
    }
  });
});

describe('a date that is sent', () => {
  test.each(['1900-01-01', '2026-12-20', '2028-02-29'])('%s is taken', (date) => {
    expect(IsoDate.safeParse(date).success).toBe(true);
  });

  test('so is every date that a user may type', () => {
    for (const calendar of ['ethiopian', 'gregorian'] as const) {
      for (const [year, month, day] of [
        [1900, 1, 1],
        [2200, calendar === 'ethiopian' ? 13 : 12, calendar === 'ethiopian' ? 5 : 31],
      ] as const) {
        const { date } = recordDate({ calendar, precision: 'day', year, month, day }, '2026-12-20');
        expect(IsoDate.safeParse(date).success, date).toBe(true);
      }
    }
  });

  test.each(['0000-01-01', '0001-01-01', '1899-12-31', '2300-01-01', '2027-02-29', '2026-13-01'])(
    '%s is refused',
    (date) => {
      expect(IsoDate.safeParse(date).success).toBe(false);
    },
  );
});

describe('showing a date', () => {
  const texts = i18next.createInstance();
  void texts.init({
    resources: { en: { calendar: english }, am: { calendar: amharic } },
    initAsync: false,
  });

  test.each([
    { precision: 'day', ethiopian: '17 Tikimt 2019 E.C.', gregorian: '27 October 2026 G.C.' },
    {
      precision: 'month',
      ethiopian: 'Tikimt 2019 E.C. (approximate)',
      gregorian: 'October 2026 G.C. (approximate)',
    },
    {
      precision: 'year',
      ethiopian: '2019 E.C. (approximate)',
      gregorian: '2026 G.C. (approximate)',
    },
    {
      precision: 'age',
      ethiopian: '2019 E.C. (approximate)',
      gregorian: '2026 G.C. (approximate)',
    },
  ] as const)('known to the $precision: $ethiopian', ({ precision, ethiopian, gregorian }) => {
    const recorded = { date: '2026-10-27', precision };
    const t = texts.getFixedT('en');

    expect(formatDate(recorded, 'ethiopian', t)).toBe(ethiopian);
    expect(formatDate(recorded, 'gregorian', t)).toBe(gregorian);
  });

  test('a date without a precision is a full date', () => {
    expect(formatDate('2027-09-11', 'ethiopian', texts.getFixedT('en'))).toBe('6 Pagume 2019 E.C.');
  });

  test('in Amharic both the month and the era are Amharic', () => {
    const shown = formatDate('2026-10-27', 'ethiopian', texts.getFixedT('am'));

    expect(shown).toContain(amharic.ethiopian.months[2]);
    expect(shown).toMatch(/17.*2019/);
    expect(shown).not.toMatch(/\p{Script=Latin}/u);
  });
});

describe('the days of a month or a year', () => {
  const [ethiopian, gregorian] = ['ethiopian', 'gregorian'] as const;
  test.each([
    ['Tikimt 2019', ethiopian, 2019, 2, '2026-10-11', '2026-11-09'],
    ['Pagume of a leap year, with six days', ethiopian, 2015, 13, '2023-09-06', '2023-09-11'],
    ['Pagume of another year, with five', ethiopian, 2018, 13, '2026-09-06', '2026-09-10'],
    ['2018 with its Pagume', ethiopian, 2018, undefined, '2025-09-11', '2026-09-10'],
    ['February of a leap year', gregorian, 2028, 2, '2028-02-01', '2028-02-29'],
    ['a Gregorian year', gregorian, 2026, undefined, '2026-01-01', '2026-12-31'],
  ])('%s', (_, calendar, year, month, first, last) => {
    expect(periodOf(calendar, year, month)).toEqual({ first, last });
  });
});
