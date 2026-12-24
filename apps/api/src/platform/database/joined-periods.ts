import { daysAfter, type IsoDate } from '@wbssms/shared/calendar';

/**
 * What becomes of dated periods, such as the Statuses of a Member, when two records of one person are
 * joined. On the days on which both have one, those of one record hold, and the other record tells
 * what was so before. Nothing is decided anew, so nobody gets a standing that was never recorded.
 */
interface Span {
  startsOn: IsoDate;
  endsOn: IsoDate | null;
}

/** Without those that were replaced before they began, and so cover no day. */
export const covering = <T extends Span>(periods: readonly T[]): T[] =>
  periods
    .filter(({ startsOn, endsOn }) => endsOn === null || endsOn >= startsOn)
    .sort((one, other) => one.startsOn.localeCompare(other.startsOn));

export const firstDayOf = (periods: readonly Span[]): IsoDate | undefined =>
  covering(periods)[0]?.startsOn;

/** Whether both say the same about every day on which both say something, by `valueOf`. */
export function agree<T extends Span>(
  one: readonly T[],
  other: readonly T[],
  valueOf: (period: T) => string,
): boolean {
  const firstDays = [firstDayOf(one), firstDayOf(other)];
  if (firstDays.includes(undefined)) return true;
  const from = firstDays.sort().at(-1)!;
  const [a, b] = [one, other].map((periods) => {
    const steps: [IsoDate, string][] = [];
    for (const period of covering(periods)) {
      if (period.endsOn !== null && period.endsOn < from) continue;
      const value = valueOf(period);
      if (steps.at(-1)?.[1] !== value) steps.push([laterOf(period.startsOn, from), value]);
    }
    return JSON.stringify(steps);
  });
  return a === b;
}

/** The periods of the other record that change, so that they end before those that hold begin. */
export const givingWay = <T extends Span>(periods: readonly T[], holding: readonly Span[]): T[] =>
  cut(periods, firstDayOf(holding)).filter((period, index) => period !== periods[index]);

/** Both together, the first one first. */
export const joined = <T extends Span>(holding: readonly T[], other: readonly T[]): T[] =>
  covering([...cut(other, firstDayOf(holding)), ...holding]);

/** The periods as they are if something else holds from a day on. */
const cut = <T extends Span>(periods: readonly T[], from: IsoDate | undefined): T[] =>
  periods.map((period) =>
    from !== undefined && (period.endsOn === null || period.endsOn >= from)
      ? { ...period, endsOn: daysAfter(laterOf(from, period.startsOn), -1) }
      : period,
  );

const laterOf = (one: IsoDate, other: IsoDate): IsoDate => (one > other ? one : other);
