import { Inject, Injectable } from '@nestjs/common';
import {
  dateInAddisAbaba,
  daysAfter,
  type IsoDate,
  monthsAfter,
  toEthiopian,
  toGregorian,
} from '@wbssms/shared/calendar';
import { and, gte, inArray, isNotNull, isNull, min, or } from 'drizzle-orm';
import { Clock } from '../../platform/clock.ts';
import { DailyJobs } from '../../platform/daily-jobs.ts';
import { Database } from '../../platform/database/database.ts';
import { SafeLogger } from '../../platform/safe-log.ts';
import { Thresholds } from '../settings/index.ts';
import { AttendanceFigures, begunIn, type MonthFigures } from './attendance-figures.ts';
import { overIfBegunBefore } from './attendance-window.ts';
import { lockedIfClosedBefore } from './locking.ts';
import { schoolMonth, session } from './tables.ts';

/**
 * How long after its last day a month waits for a Session that somebody opened and nobody closed. Then
 * it is stored without that Session, so that a forgotten one does not hide the month for ever.
 */
const DAYS_FOR_OPEN_SESSIONS = 30;

/** An Ethiopian month. The days of Pagume belong to Nehase. */
interface Month {
  from: IsoDate;
  to: IsoDate;
}

/**
 * The attendance of the whole school by month, for whoever may see totals but no names. A month is
 * shown once nothing more can come to it, as a whole, and never changes afterwards. The log says who was
 * merged or corrected and which Session was closed, so any difference between two looks at a month
 * would tell what those people had been.
 */
@Injectable()
export class SchoolMonths {
  readonly #logger = new SafeLogger('SchoolMonths');

  constructor(
    @Inject(Database) private readonly database: Database,
    @Inject(Clock) private readonly clock: Clock,
    @Inject(Thresholds) private readonly thresholds: Thresholds,
    @Inject(AttendanceFigures) private readonly figures: AttendanceFigures,
    @Inject(DailyJobs) jobs: DailyJobs,
  ) {
    jobs.register('attendance of the school', () => this.#storeAll());
  }

  /** The months of an Ethiopian year that are over: those that are stored, and those that wait. */
  async ofYear(year: number): Promise<{ months: (Month & MonthFigures)[]; waiting: Month[] }> {
    const over = monthsOf(year).filter(({ to }) => to < this.clock.today());
    const stored = await this.#stored(over);
    const answer: Awaited<ReturnType<SchoolMonths['ofYear']>> = { months: [], waiting: [] };
    for (const month of over) {
      const figures = stored.get(month.from);
      if (figures) answer.months.push({ ...month, ...figures });
      else if (await this.#hasSessions(month)) answer.waiting.push(month);
      // Nothing can come to it any more, because no Session is set up on a day that has passed.
      else answer.months.push({ ...month, ...NOTHING });
    }
    return answer;
  }

  /**
   * The daily job. It also stores what became ready while it did not run: each month by itself, so if it
   * is interrupted, the next run goes on with those that are missing.
   */
  async #storeAll(): Promise<void> {
    const [first] = await this.database.connection
      .select({ startsAt: min(session.startsAt) })
      .from(session);
    if (!first?.startsAt) return;
    const [since, today] = [dateInAddisAbaba(first.startsAt), this.clock.today()];
    const months: Month[] = [];
    for (let { year } = toEthiopian(since); year <= toEthiopian(today).year; year += 1) {
      months.push(...monthsOf(year).filter(({ to }) => since <= to && to < today));
    }
    const stored = await this.#stored(months);
    let failures = 0;
    for (const month of months) {
      if (stored.has(month.from)) continue;
      try {
        await this.#store(month);
      } catch (error) {
        this.#logger.error(error);
        failures += 1;
      }
    }
    if (failures > 0) throw new Error(`Months that could not be stored: ${failures}`);
  }

  /**
   * Does nothing if the month has to wait, or if another copy of the API was faster. It needs no lock,
   * so it holds nobody up: a Session that is closed after the question is not Locked, and so not
   * counted.
   */
  async #store(month: Month): Promise<void> {
    const { lockingDays } = await this.thresholds.current();
    const closedBefore = lockedIfClosedBefore(this.clock.today(), lockingDays);
    if (await this.#mustWait(month, closedBefore)) return;
    const figures = await this.figures.ofSchool(month, { closedBefore });
    await this.database.connection
      .insert(schoolMonth)
      .values({ ...figures, firstDay: month.from, storedAt: this.clock.now() })
      .onConflictDoNothing();
  }

  /** Whether a Session of the month can still be opened, closed or corrected. */
  async #mustWait(month: Month, closedBefore: Date): Promise<boolean> {
    const waitsForOpen = this.clock.today() <= daysAfter(month.to, DAYS_FOR_OPEN_SESSIONS);
    const [unsettled] = await this.database.connection
      .select({ id: session.id })
      .from(session)
      .where(
        and(
          begunIn(month),
          or(
            gte(session.closedAt, closedBefore),
            and(
              isNull(session.closedAt),
              or(
                gte(session.startsAt, overIfBegunBefore(this.clock.now())),
                // Its attendance can still be entered from a paper list.
                gte(session.startsAt, closedBefore),
                waitsForOpen ? isNotNull(session.openedAt) : undefined,
              ),
            ),
          ),
        ),
      )
      .limit(1);
    return unsettled !== undefined;
  }

  async #hasSessions(month: Month): Promise<boolean> {
    const found = await this.database.connection
      .select({ id: session.id })
      .from(session)
      .where(begunIn(month))
      .limit(1);
    return found.length > 0;
  }

  /** What is stored about these months, by their first day. */
  async #stored(months: readonly Month[]): Promise<Map<IsoDate, MonthFigures>> {
    const rows = await this.database.connection
      .select()
      .from(schoolMonth)
      .where(
        inArray(
          schoolMonth.firstDay,
          months.map(({ from }) => from),
        ),
      );
    return new Map(
      rows.map(({ firstDay, sessions, came, didNotCome, visits, peopleExpected }) => [
        firstDay,
        { sessions, came, didNotCome, visits, peopleExpected },
      ]),
    );
  }
}

const NOTHING: MonthFigures = {
  ...{ sessions: 0, came: 0, didNotCome: 0, visits: 0, peopleExpected: 0 },
};

function monthsOf(year: number): Month[] {
  const begins = toGregorian({ year, month: 1, day: 1 });
  return Array.from({ length: 12 }, (_, index) => ({
    from: monthsAfter(begins, index),
    to: daysAfter(monthsAfter(begins, index + 1), -1),
  }));
}
