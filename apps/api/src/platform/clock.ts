import { dateInAddisAbaba, type IsoDate } from '@wbssms/shared/calendar';

/** The only source of the current time. Tests replace it, so nothing else may read the system time. */
export abstract class Clock {
  abstract now(): Date;

  /** The date in Addis Ababa. For three hours a day that is not the date in UTC. */
  today(): IsoDate {
    return dateInAddisAbaba(this.now());
  }
}

export class SystemClock extends Clock {
  now(): Date {
    return new Date();
  }
}
