import { HttpStatus } from '@nestjs/common';
import {
  ageOn,
  daysAfter,
  type IsoDate,
  isMinor,
  monthsAfter,
  type RecordedDate,
  yearsBefore,
} from '@wbssms/shared/calendar';
import { SPECIAL_REGULAR_YEARS } from '@wbssms/shared/decisions';
import { type FormType, MEMBERSHIP_AGE } from '@wbssms/shared/membership';
import type { Category, Status } from '@wbssms/shared/standing';
import { ApiError } from '../../platform/api-error.ts';
import type { PersonOnDay } from '../people/index.ts';
import type { FormToFile } from './memberships.ts';
import type { NewStatuses } from './periods.ts';

/** How long the fixed Probations last. */
const TRANSFER_MONTHS = 3;
const CLERGY_MONTHS = 6;

/** What the rules need to know about someone who files a Form. */
export type Applicant = Pick<PersonOnDay, 'birthDate' | 'isLearner' | 'category' | 'status'> &
  Partial<Pick<PersonOnDay, 'isFormerLearner'>>;

/**
 * Why this person cannot file such a Form on that day, or undefined if they can. The age is that of
 * the estimate if the birth date is approximate, except that someone counts as a child until they
 * are certainly 18.
 */
export function objectionTo(
  type: FormType,
  { birthDate, isLearner, isFormerLearner, category, status }: Applicant,
  day: IsoDate,
): ApiError | undefined {
  if (isFormerLearner) return learnerHasLeft();
  if (!birthDate || !(isLearner || category)) {
    return new ApiError(
      HttpStatus.CONFLICT,
      'membership.not_registered',
      'The person is on record only for someone else, without a gender and birth date',
    );
  }
  if (category) {
    if (status === 'terminated') return hasLeft();
    if (type !== 'permanent') {
      return new ApiError(HttpStatus.CONFLICT, 'membership.already_member', 'Already a Member');
    }
    if (category !== 'child' && category !== 'candidate') {
      return new ApiError(
        HttpStatus.CONFLICT,
        'membership.form_not_needed',
        'Only a Child or a Candidate becomes Regular with a Permanent Form',
      );
    }
  }
  return objectionToAge(type, birthDate, day);
}

/** Why someone of this birth date is too young or too old for a Form on a day. */
function objectionToAge(
  type: FormType,
  birthDate: RecordedDate,
  day: IsoDate,
): ApiError | undefined {
  if (day < birthDate.date || ageOn(birthDate.date, day) < MEMBERSHIP_AGE) {
    return new ApiError(
      HttpStatus.BAD_REQUEST,
      'membership.too_young',
      `Nobody becomes a Member before the age of ${MEMBERSHIP_AGE}`,
    );
  }
  if (type === 'child' && !isMinor(birthDate, day)) {
    return new ApiError(
      HttpStatus.BAD_REQUEST,
      'membership.child_form_of_adult',
      'A Child Form is only for someone under 18',
    );
  }
  if (type === 'permanent' && isMinor(birthDate, day)) {
    return new ApiError(
      HttpStatus.BAD_REQUEST,
      'membership.permanent_form_of_child',
      'A Permanent Form is only for someone who is 18 or older',
    );
  }
  return undefined;
}

/** The Form that whoever is in a Category filed last. */
const formFor: Record<Category, FormType> = {
  child: 'child',
  candidate: 'temporary',
  regular: 'permanent',
  special_regular: 'permanent',
  honorary: 'honorary',
};

/**
 * For a query: whoever is too young for a Category was born after this day. It finds some who are
 * not, because of approximate birth dates, so ask `fitsCategory` about each.
 */
export function youngBornAfter(day: IsoDate): Record<Category, IsoDate> {
  const belowAge = (age: number) => yearsBefore(day, age + 1);
  return {
    child: belowAge(MEMBERSHIP_AGE),
    candidate: belowAge(18),
    regular: belowAge(18),
    special_regular: belowAge(18 + SPECIAL_REGULAR_YEARS),
    honorary: belowAge(MEMBERSHIP_AGE),
  };
}

/**
 * Whether people of this birth date are in a Category on a day: whether they are of an age for its
 * Form. A Special Regular Member has been Regular for more than so many years, and so was of an
 * age for that Form before them. A Candidate who became one by age, without a Form, is 18.
 */
export function fitsCategory(
  { category, cameByAge }: { category: Category; cameByAge: boolean },
  birthDate: RecordedDate,
  day: IsoDate,
): boolean {
  const type = cameByAge ? 'permanent' : formFor[category];
  const filed =
    category === 'special_regular' ? daysAfter(yearsBefore(day, SPECIAL_REGULAR_YEARS), -1) : day;
  return !objectionToAge(type, birthDate, filed);
}

export const hasLeft = () =>
  new ApiError(
    HttpStatus.CONFLICT,
    'membership.terminated',
    'Whoever left the school returns through a readmission and nothing else',
  );

export const learnerHasLeft = () =>
  new ApiError(
    HttpStatus.CONFLICT,
    'membership.learner_has_left',
    'It is on record that this Learner has left or died. First somebody records that they are back',
  );

/** Why someone without a Section cannot become a Member. */
export const sectionNeeded = () =>
  new ApiError(
    HttpStatus.CONFLICT,
    'membership.section_needed',
    'The Member Number begins with the letter of a Section, and no Section has this age',
  );

export const categoryFrom: Record<FormType, Category> = {
  child: 'child',
  temporary: 'candidate',
  permanent: 'regular',
  honorary: 'honorary',
};

/** The Status, or several that follow each other, of someone who files this as their first Form. */
export function statusesFrom(form: FormToFile, startsOn: IsoDate): NewStatuses {
  switch (form.type) {
    case 'temporary': {
      // Nobody becomes Active without a Permanent Form, so even a fixed Probation has no end yet.
      const isTransfer = form.basis === 'transfer';
      const probationEndsOn = isTransfer ? lastDayOf(startsOn, TRANSFER_MONTHS) : null;
      return [{ status: 'probation', startsOn, probationEndsOn }];
    }
    case 'permanent': {
      if (!form.clergy) return [{ status: 'active', startsOn }];
      const endsOn = lastDayOf(startsOn, CLERGY_MONTHS);
      return [
        { status: 'probation', startsOn, probationEndsOn: endsOn },
        { status: 'active', startsOn: daysAfter(endsOn, 1) },
      ];
    }
    case 'child':
    case 'honorary':
      return [{ status: 'active', startsOn }];
  }
}

/** The same for a Child or Candidate who files a Permanent Form. Undefined if nothing changes. */
export function statusesAfterPermanentForm(
  form: Extract<FormToFile, { type: 'permanent' }>,
  present: { status: Status; probationEndsOn: IsoDate | null },
  day: IsoDate,
): NewStatuses | undefined {
  // Only a Probation ends with it. Whoever is Active stays so, and a leave goes on.
  if (present.status !== 'probation') return undefined;
  if (form.clergy) return statusesFrom(form, day);
  const { probationEndsOn } = present;
  const isOver = !probationEndsOn || probationEndsOn < day;
  return [{ status: 'active', startsOn: isOver ? day : daysAfter(probationEndsOn, 1) }];
}

const lastDayOf = (startsOn: IsoDate, months: number): IsoDate =>
  daysAfter(monthsAfter(startsOn, months), -1);
