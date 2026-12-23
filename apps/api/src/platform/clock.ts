/** The only source of the current time. Tests replace it, so nothing else may read the system time. */
export abstract class Clock {
  abstract now(): Date;
}

export class SystemClock extends Clock {
  now(): Date {
    return new Date();
  }
}
