import { HttpStatus } from '@nestjs/common';
import type { AttendanceWindow, Session } from '@wbssms/shared/attendance';
import { ApiError } from '../../platform/api-error.ts';

const HOUR = 3_600_000;
/** From how long before a Session begins attendance can be taken, and until how long after. */
const BEFORE = 3 * HOUR;
/** Long enough for a night vigil. */
const AFTER = 12 * HOUR;

/** When attendance can be taken at a Session, and where this moment is. Both ends are included. */
export function windowOf({ startsAt }: Pick<Session, 'startsAt'>, now: Date): AttendanceWindow {
  const start = new Date(startsAt).getTime();
  const [from, until] = [new Date(start - BEFORE), new Date(start + AFTER)];
  return {
    from: from.toISOString(),
    until: until.toISOString(),
    timing: now < from ? 'before' : now > until ? 'after' : 'during',
  };
}

/** Attendance can no longer be taken at the Sessions that began before this moment. */
export const overIfBegunBefore = (now: Date): Date => new Date(now.getTime() - AFTER);

/** Refuses what may only be done while attendance can be taken. */
export function requireWindow(session: Pick<Session, 'startsAt'>, now: Date): void {
  const { timing, from, until } = windowOf(session, now);
  if (timing === 'before') {
    throw new ApiError(
      HttpStatus.CONFLICT,
      'attendance.too_early',
      `Attendance can be taken from ${from}`,
    );
  }
  if (timing === 'after') {
    throw new ApiError(
      HttpStatus.CONFLICT,
      'attendance.too_late',
      `Attendance could be taken until ${until}`,
    );
  }
}
