import { type BeforeApplicationShutdown, Inject, Injectable } from '@nestjs/common';
import type { IsoDate } from '@wbssms/shared/calendar';
import { Clock } from './clock.ts';
import { SafeLogger } from './safe-log.ts';

/**
 * Work that has to be done for today, whenever it is called. It may be called again on the same day,
 * by another copy of the API at the same moment, or for the first time after days when the server was
 * off. So it must find out by itself what is left to do.
 */
type DailyJob = () => Promise<void>;

const TEN_MINUTES = 600_000;

/**
 * Does what has to be done once a day. The API starts this with itself: at once, and then within ten
 * minutes after each midnight in Addis Ababa. A job that fails is tried again every ten minutes.
 * Commands do not start it, and neither do tests, which call `run` instead.
 */
@Injectable()
export class DailyJobs implements BeforeApplicationShutdown {
  readonly #jobs = new Map<string, DailyJob>();
  readonly #logger = new SafeLogger('DailyJobs');
  #timer: NodeJS.Timeout | undefined;
  #running: Promise<void> | undefined;
  #doneFor: IsoDate | undefined;

  constructor(@Inject(Clock) private readonly clock: Clock) {}

  /** Called once, in the constructor of the service that does the work. */
  register(name: string, job: DailyJob): void {
    if (this.#jobs.has(name)) throw new Error(`The daily job ${name} is registered twice`);
    this.#jobs.set(name, job);
  }

  /** Does everything now, one job after the other. If one fails, so does this, after the others. */
  async run(): Promise<void> {
    const failed: string[] = [];
    for (const [name, job] of this.#jobs) {
      try {
        await job();
      } catch (error) {
        this.#logger.error(error);
        failed.push(name);
      }
    }
    if (failed.length > 0) throw new Error(`Daily jobs failed: ${failed.join(', ')}`);
  }

  /** Comparing dates every few minutes, unlike one long timer, also survives a computer's sleep. */
  start(checkEvery = TEN_MINUTES): void {
    this.#timer = setInterval(() => this.#runOnceToday(), checkEvery);
    this.#runOnceToday();
  }

  #runOnceToday(): void {
    const today = this.clock.today();
    if (this.#running || this.#doneFor === today) return;
    this.#running = this.run()
      .then(() => {
        this.#doneFor = today;
        console.log(`Daily jobs done for ${today}`);
      })
      .catch((error: unknown) => this.#logger.error(error))
      .finally(() => (this.#running = undefined));
  }

  /** Before the database is closed. */
  async beforeApplicationShutdown(): Promise<void> {
    clearInterval(this.#timer);
    await this.#running;
  }
}
