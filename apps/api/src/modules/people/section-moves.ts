import { HttpStatus, Inject, Injectable } from '@nestjs/common';
import { ageOn, type IsoDate } from '@wbssms/shared/calendar';
import type { SectionDecision } from '@wbssms/shared/decisions';
import { sectionForAge } from '@wbssms/shared/settings';
import { eq } from 'drizzle-orm';
import { ApiError } from '../../platform/api-error.ts';
import { Clock } from '../../platform/clock.ts';
import { Database } from '../../platform/database/database.ts';
import { isTooFarAhead, type Place, placeFor } from '../../platform/database/periods.ts';
import { AuditTrail, changesBetween } from '../audit/index.ts';
import { Sections } from '../settings/index.ts';
import type { PersonOnDay } from './people.ts';
import { type SectionPeriodOnRecord, SectionPeriods } from './section-periods.ts';
import { person as personTable } from './tables.ts';

/** Moves people from one Section to another, as the school decided. */
@Injectable()
export class SectionMoves {
  constructor(
    @Inject(Database) private readonly database: Database,
    @Inject(Clock) private readonly clock: Clock,
    @Inject(AuditTrail) private readonly audit: AuditTrail,
    @Inject(Sections) private readonly sections: Sections,
    @Inject(SectionPeriods) private readonly periods: SectionPeriods,
  ) {}

  /** Every Section that the person has had, with why. The caller decides who may read it. */
  history(personId: string): Promise<SectionPeriodOnRecord[]> {
    return this.periods.of(personId);
  }

  /** Where a move on that day would fit, and why there can be none, if so. */
  async placeOn(
    person: PersonOnDay,
    day: IsoDate,
  ): Promise<Place<SectionPeriodOnRecord> & { objection: ApiError | undefined }> {
    const today = this.clock.today();
    const place = placeFor(await this.periods.of(person.id), day, today);
    if (place.earliest !== undefined) return { ...place, objection: refusedDate(place.problem) };

    // Someone who was too young for a Section when they were registered, or is on record only for
    // another person.
    const [found] = await this.database.connection
      .select({ learnerFrom: personTable.learnerFrom })
      .from(personTable)
      .where(eq(personTable.id, person.id));
    const { birthDate } = person;
    const earliest = found?.learnerFrom ?? undefined;
    if (!earliest || !birthDate) return { ...place, objection: notRegistered() };
    const objection =
      day < earliest
        ? refusedDate('before_beginning')
        : isTooFarAhead(day, today)
          ? refusedDate('too_far_ahead')
          : // A birth date can be corrected to a later day than that of the registration.
            day >= birthDate.date &&
              sectionForAge(await this.sections.on(day), ageOn(birthDate.date, day))
            ? undefined
            : tooYoung();
    return { ...place, earliest, objection };
  }

  /** Call it in a transaction that has locked the person. */
  async move(person: PersonOnDay, decision: SectionDecision): Promise<void> {
    const { startsOn, reason, decisionReference } = decision;
    const { id: sectionId } = await this.sections.require(decision.sectionId);
    const { present, objection } = await this.placeOn(person, startsOn);
    if (objection) throw objection;
    if (present?.sectionId === sectionId) {
      throw new ApiError(
        HttpStatus.CONFLICT,
        'people.same_section',
        'The person belongs to this Section on that day already',
      );
    }
    await this.periods.move(person.id, {
      ...{ sectionId, startsOn, reason, decisionReference },
      decidedAt: this.clock.now(),
    });
    await this.audit.recordChange({
      action: 'people.section_moved',
      recordType: 'people.person',
      recordId: person.id,
      personId: person.id,
      // Auditors may see neither the Section of a person nor why it changed.
      changes: changesBetween(
        { sectionId: present?.sectionId ?? null, startsOn: null },
        { sectionId, startsOn, reason, decisionReference },
        { sensitive: 'all' },
      ),
    });
  }
}

const notRegistered = () =>
  new ApiError(
    HttpStatus.CONFLICT,
    'people.not_registered',
    'The person is on record only for someone else and has no Section',
  );

const tooYoung = () =>
  new ApiError(
    HttpStatus.BAD_REQUEST,
    'people.too_young_for_section',
    'Someone younger than the first Section has none',
  );

function refusedDate(problem: Place<never>['problem']): ApiError | undefined {
  const startsOn = (message: string) => [{ path: 'startsOn', message }];
  switch (problem) {
    case 'before_beginning':
      return new ApiError(
        HttpStatus.BAD_REQUEST,
        'people.before_registration',
        'The person was not in the register yet',
        startsOn('must not be before the registration'),
      );
    case 'later_change':
      return new ApiError(
        HttpStatus.CONFLICT,
        'people.later_move',
        'A later move is on record',
        startsOn('must not be before the last move'),
      );
    case 'too_far_ahead':
      return new ApiError(
        HttpStatus.BAD_REQUEST,
        'people.too_far_ahead',
        'The day is too far in the future',
        startsOn('must not be more than a year ahead'),
      );
    case undefined:
      return undefined;
  }
}
