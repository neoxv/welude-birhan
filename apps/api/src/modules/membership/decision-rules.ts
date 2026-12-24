import { HttpStatus } from '@nestjs/common';
import { ageOn, daysAfter, daysBetween, type IsoDate, yearsBefore } from '@wbssms/shared/calendar';
import { SPECIAL_REGULAR_YEARS, type StatusDecision } from '@wbssms/shared/decisions';
import type { Category, Status } from '@wbssms/shared/standing';
import { ApiError } from '../../platform/api-error.ts';
import type { Place } from '../../platform/database/periods.ts';
import type { CategoryPeriod, NewStatuses, StatusPeriod } from './periods.ts';

/** What the HR Head may record about a Membership, and what follows from it. */

/** The spec's table of Status changes. Nothing else is possible. */
const following: Record<Status, readonly Status[]> = {
  probation: ['active', 'terminated'],
  active: ['on_leave', 'suspended', 'terminated'],
  on_leave: ['active', 'suspended', 'terminated'],
  suspended: ['active', 'terminated'],
  terminated: ['probation'],
};

/** A Membership on the day on which a decision would take effect. */
export interface Moment {
  day: IsoDate;
  status: Place<StatusPeriod>;
  category: Place<CategoryPeriod>;
  /** As a Regular Member before that day. */
  regular: { days: number };
}

export function objectionToStatus(
  to: Status,
  { day, status, category }: Moment,
): ApiError | undefined {
  if (status.problem) return refusedDate(status.problem);
  const present = status.present!;
  if (!following[present.status].includes(to)) {
    return new ApiError(
      HttpStatus.CONFLICT,
      'membership.status_not_possible',
      `${to} cannot follow ${present.status}`,
    );
  }
  if (present.status !== 'probation' || to !== 'active') return undefined;
  // Every other Category begins with a Form of its own, after which nothing more is owed.
  if (category.present!.category === 'candidate') {
    return new ApiError(
      HttpStatus.CONFLICT,
      'membership.permanent_form_needed',
      'A Candidate becomes Active by filing a Permanent Form',
    );
  }
  if (day <= (present.probationEndsOn ?? present.startsOn)) {
    return new ApiError(
      HttpStatus.CONFLICT,
      'membership.probation_not_over',
      'Probation has not ended by that day',
    );
  }
  return undefined;
}

export function objectionToSpecialRegular({
  day,
  status,
  category,
  regular,
}: Moment): ApiError | undefined {
  if (category.problem) return refusedDate(category.problem);
  // Someone who has left the school is not a Regular Member, whatever their Category was.
  if (category.present!.category !== 'regular' || status.present!.status === 'terminated') {
    return new ApiError(
      HttpStatus.CONFLICT,
      'membership.category_not_possible',
      'Only a Regular Member becomes Special Regular',
    );
  }
  return objectionToRegularTime(regular.days, day);
}

/** Why so many days as a Regular Member before this one are not enough for Special Regular. */
export function objectionToRegularTime(days: number, day: IsoDate): ApiError | undefined {
  if (daysAfter(day, -days) >= yearsBefore(day, SPECIAL_REGULAR_YEARS)) {
    return new ApiError(
      HttpStatus.CONFLICT,
      'membership.regular_too_short',
      `It takes more than ${SPECIAL_REGULAR_YEARS} years as a Regular Member`,
    );
  }
  return undefined;
}

/**
 * How many days before this one someone was a Regular Member: every day in the Category Regular on
 * which they had not left the school. Probation, a leave and a suspension count, because the
 * Membership goes on. Only what is on record counts, so an import must enter earlier times.
 */
export function regularDaysBefore(
  day: IsoDate,
  categories: readonly CategoryPeriod[],
  statuses: readonly StatusPeriod[],
): number {
  const sum = (days: number[]) => days.reduce((total, count) => total + count, 0);
  return sum(
    categories
      .filter(({ category }) => category === 'regular')
      .map((regular) => {
        const from = regular.startsOn;
        const to = earlier(dayAfter(regular.endsOn), day);
        const away = statuses
          .filter(({ status }) => status === 'terminated')
          .map(({ startsOn, endsOn }) =>
            daysIn(later(startsOn, from), earlier(dayAfter(endsOn), to)),
          );
        return daysIn(from, to) - sum(away);
      }),
  );
}

/** Completed Ethiopian years, as if those days had been in a row until this one. */
export const yearsOf = (days: number, day: IsoDate): number => ageOn(daysAfter(day, -days), day);

/**
 * The Status that was decided, and Active after its last day if there is one. A Candidate on
 * Probation has no such day, because they stay on it until they file a Permanent Form.
 */
export function statusesDecided(decision: StatusDecision, category: Category): NewStatuses {
  const { status, startsOn } = decision;
  const endsOn = 'endsOn' in decision ? decision.endsOn : null;
  if (!endsOn) return [{ status, startsOn }];
  const probationEndsOn = status === 'probation' ? endsOn : null;
  if (probationEndsOn && category === 'candidate') return [{ status, startsOn, probationEndsOn }];
  return [
    { status, startsOn, endsOn, probationEndsOn },
    { status: 'active', startsOn: daysAfter(endsOn, 1) },
  ];
}

export function refusedDate(problem: NonNullable<Place<never>['problem']>): ApiError {
  const startsOn = (message: string) => [{ path: 'startsOn', message }];
  switch (problem) {
    case 'before_beginning':
      return new ApiError(
        HttpStatus.BAD_REQUEST,
        'membership.before_joining',
        'Nothing about a Membership can have changed before it began',
        startsOn('must not be before joining'),
      );
    case 'later_change':
      return new ApiError(
        HttpStatus.CONFLICT,
        'membership.later_change',
        'A later change is on record, which depends on what was so before it',
        startsOn('must not be before the last change'),
      );
    case 'too_far_ahead':
      return new ApiError(
        HttpStatus.BAD_REQUEST,
        'membership.too_far_ahead',
        'The day is too far in the future',
        startsOn('must not be more than a year ahead'),
      );
  }
}

const dayAfter = (day: IsoDate | null) => day && daysAfter(day, 1);
const earlier = (first: IsoDate | null, second: IsoDate): IsoDate =>
  first && first < second ? first : second;
const later = (first: IsoDate, second: IsoDate): IsoDate => (first > second ? first : second);
const daysIn = (from: IsoDate, to: IsoDate): number => Math.max(0, daysBetween(from, to));
