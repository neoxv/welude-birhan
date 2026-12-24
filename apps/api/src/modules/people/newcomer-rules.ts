import { HttpStatus } from '@nestjs/common';
import {
  ageOn,
  type IsoDate,
  isMinor,
  recordBirth,
  type RecordedDate,
  spanOf,
  yearsBefore,
} from '@wbssms/shared/calendar';
import type { NewFamily } from '@wbssms/shared/people';
import { type Section, sectionForAge } from '@wbssms/shared/settings';
import { ApiError } from '../../platform/api-error.ts';
import { type Known, missingDetails } from './completeness.ts';

/**
 * What must be so of everyone who is registered, by a request or by an import, and stays so when their
 * details are changed. Each rule is here once and needs no database, so that thousands of rows can be
 * checked by it: see `NewcomerChecks`.
 */

/** The birth date as it may be stored. Refuses one that lies in the future. `path` is its place in the request. */
export function possibleBirth(
  typed: RecordedDate,
  today: IsoDate,
  path = 'personal.birthDate',
): RecordedDate {
  const birthDate = recordBirth(typed, today);
  if (birthDate) return birthDate;
  throw new ApiError(
    HttpStatus.BAD_REQUEST,
    'people.birth_date_in_future',
    'Nobody can be born after today',
    [{ path, message: 'must not be in the future' }],
  );
}

/** The Section that was chosen, or else the one that fits the age. Null if they are too young. */
export function sectionFor(
  chosen: string | undefined,
  birthDate: RecordedDate,
  sections: readonly Section[],
  today: IsoDate,
): string | null {
  const fitting = sectionForAge(sections, ageOn(birthDate.date, today));
  if (!chosen) return fitting?.id ?? null;
  if (!fitting) {
    throw new ApiError(
      HttpStatus.BAD_REQUEST,
      'people.too_young_for_section',
      'Someone younger than the first Section has none',
      [{ path: 'sectionId', message: 'must be left out' }],
    );
  }
  return chosen;
}

/** Refuses consent without the guardian who gives it. */
export function requireGiver({ guardian, consent }: NewFamily): void {
  if (!consent || guardian) return;
  throw new ApiError(
    HttpStatus.BAD_REQUEST,
    'family.not_responsible',
    'Consent needs a guardian who gives it',
    [{ path: 'family.guardian', message: 'must be there' }],
  );
}

export function requireGivenBy(today: IsoDate, givenOn: IsoDate): void {
  if (givenOn <= today) return;
  throw new ApiError(
    HttpStatus.BAD_REQUEST,
    'family.consent_in_future',
    'Consent cannot be given after today',
    [{ path: 'family.consent.givenOn', message: 'must not be in the future' }],
  );
}

/** Nobody is given a guardian who has died. */
export function requireAlive(diedOn: IsoDate | undefined): void {
  if (!diedOn) return;
  throw new ApiError(
    HttpStatus.BAD_REQUEST,
    'family.guardian_dead',
    'The guardian is recorded as dead',
    [{ path: 'family.guardian', message: 'must be somebody else' }],
  );
}

/** Refuses consent of someone who had died by that day. */
export function requireGivenInLife(diedOn: IsoDate | undefined, givenOn: IsoDate): void {
  if (!diedOn || givenOn <= diedOn) return;
  throw new ApiError(
    HttpStatus.BAD_REQUEST,
    'family.consent_after_death',
    'The guardian is recorded as dead since an earlier day',
    [{ path: 'family.consent.givenOn', message: 'must not be after the death' }],
  );
}

/** A parent is at least so many years older. */
const PARENT_YEARS = 15;

/**
 * Whether someone with the names and phone of a child's guardian may be taken for them: an adult who
 * could be the parent by age. Someone on record without a birth date is an adult, see `isMinor`.
 */
export function couldBeParent(
  birthDate: RecordedDate | null,
  child: RecordedDate | null,
  today: IsoDate,
): boolean {
  if (isMinor(birthDate, today)) return false;
  if (!birthDate || !child) return true;
  return spanOf(birthDate).first <= yearsBefore(spanOf(child).last, PARENT_YEARS);
}

/** What is essential and still lacking: a guardian under 18, and one phone. */
export function lackingEssentials(known: Known, today: IsoDate): ApiError[] {
  const lacking: ApiError[] = [];
  if (missingDetails(known, today).includes('primaryGuardian')) {
    lacking.push(
      new ApiError(
        HttpStatus.BAD_REQUEST,
        'family.guardian_required',
        'Someone under 18 needs a primary guardian',
        [{ path: 'family.guardian', message: 'must be there' }],
      ),
    );
  }
  if (known.learnerFrom && known.phones.length === 0 && !known.guardianPhone) {
    lacking.push(
      new ApiError(
        HttpStatus.BAD_REQUEST,
        'family.phone_missing',
        'One phone is needed, of the person or of the guardian',
        [{ path: 'contact.phones.0', message: 'must be there' }],
      ),
    );
  }
  return lacking;
}
