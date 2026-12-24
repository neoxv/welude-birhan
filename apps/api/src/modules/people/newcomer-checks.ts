import { randomUUID } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import type { RecordedDate } from '@wbssms/shared/calendar';
import type { ApiErrorBody } from '@wbssms/shared/errors';
import type { MissingDetail, NewPerson } from '@wbssms/shared/people';
import { ApiError } from '../../platform/api-error.ts';
import { Clock } from '../../platform/clock.ts';
import { Sections } from '../settings/index.ts';
import { missingDetails } from './completeness.ts';
import {
  lackingEssentials,
  possibleBirth,
  requireGivenBy,
  requireGiver,
  sectionFor,
} from './newcomer-rules.ts';
import { columnsOf } from './person-details.ts';

/** What registration would refuse, by the place in the request. */
interface Objection {
  path: string;
  code: string;
}

/** What registering someone today would come to. */
export interface CheckedNewcomer {
  objections: Objection[];
  /** As it would be stored. */
  birthDate: RecordedDate;
  sectionId: string | null;
  /** What the profile would be incomplete without. */
  missing: MissingDetail[];
}

/**
 * Says of many people at once whether they could be registered, without recording anyone. It asks the
 * same rules as `Registration`, except about duplicates, for which there is `Duplicates.known()`.
 */
@Injectable()
export class NewcomerChecks {
  constructor(
    @Inject(Clock) private readonly clock: Clock,
    @Inject(Sections) private readonly sections: Sections,
  ) {}

  /**
   * Reads what the rules need to know, once for all. The people to check have a new guardian or none,
   * and items and Sections that are on offer today.
   */
  async prepare(): Promise<(newcomer: NewPerson) => CheckedNewcomer> {
    const today = this.clock.today();
    const sections = await this.sections.on(today);
    return (newcomer) => {
      const { personal, family } = newcomer;
      const objections: CheckedNewcomer['objections'] = [];
      const attempt = <T>(rule: () => T): T | undefined => {
        let result: T | undefined;
        const objection = objectionTo(() => (result = rule()));
        if (objection) objections.push(objection);
        return result;
      };
      const birthDate = attempt(() => possibleBirth(personal.birthDate, today));
      // Someone born in the future is a slip in the year. Until it is known, nothing else is said.
      const known = birthDate ?? { date: today, precision: 'day' };
      const sectionId = birthDate
        ? attempt(() => sectionFor(newcomer.sectionId, birthDate, sections, today))
        : undefined;
      attempt(() => requireGiver(family));
      if (family.consent) {
        const { givenOn } = family.consent;
        attempt(() => requireGivenBy(today, givenOn));
      }
      const guardian = family.guardian?.relative;
      const details = {
        ...columnsOf({ ...newcomer, personal: { ...personal, birthDate: known } }),
        id: randomUUID(),
        learnerFrom: today,
        registeredAt: this.clock.now(),
        primaryGuardian: !!guardian,
        guardianPhone: guardian?.kind === 'new' && guardian.phones.length > 0,
        consent: !!family.consent,
      };
      if (birthDate) objections.push(...lackingEssentials(details, today).map(objectionFrom));
      return {
        objections,
        birthDate: known,
        sectionId: sectionId ?? null,
        missing: missingDetails(details, today),
      };
    };
  }
}

/** Why the rule refuses, if it does. */
export function objectionTo(rule: () => unknown): Objection | undefined {
  try {
    rule();
    return undefined;
  } catch (error) {
    if (!(error instanceof ApiError)) throw error;
    return objectionFrom(error);
  }
}

const objectionFrom = (error: ApiError): Objection => ({
  path: (error.getResponse() as ApiErrorBody).fields?.[0]?.path ?? '',
  code: error.code,
});
