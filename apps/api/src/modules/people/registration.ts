import { randomUUID } from 'node:crypto';
import { HttpStatus, Inject, Injectable } from '@nestjs/common';
import type { Access } from '@wbssms/shared/access';
import { ageOn, type IsoDate, recordBirth, type RecordedDate } from '@wbssms/shared/calendar';
import type { NewPerson } from '@wbssms/shared/people';
import { sectionForAge } from '@wbssms/shared/settings';
import { requireAccess } from '../../platform/access.ts';
import { ApiError } from '../../platform/api-error.ts';
import { Clock } from '../../platform/clock.ts';
import { Database } from '../../platform/database/database.ts';
import { AuditTrail, changesBetween } from '../audit/index.ts';
import { Lists, Sections } from '../settings/index.ts';
import { Family } from './family.ts';
import { Newcomers } from './newcomers.ts';
import type { PersonOnDay } from './people.ts';
import { changesOf, columnsOf, requireOfferedItems } from './person-details.ts';
import { SectionPeriods } from './section-periods.ts';
import { person } from './tables.ts';

/** Records new people. */
@Injectable()
export class Registration {
  constructor(
    @Inject(Database) private readonly database: Database,
    @Inject(Clock) private readonly clock: Clock,
    @Inject(AuditTrail) private readonly audit: AuditTrail,
    @Inject(Sections) private readonly sections: Sections,
    @Inject(Lists) private readonly lists: Lists,
    @Inject(SectionPeriods) private readonly sectionPeriods: SectionPeriods,
    @Inject(Family) private readonly family: Family,
    @Inject(Newcomers) private readonly newcomers: Newcomers,
  ) {}

  /**
   * Registers a newcomer as a Learner from today on. First come the checks that need nothing saved;
   * then everything is saved in one transaction, a new guardian too, or nothing is.
   */
  async registerLearner(newcomer: NewPerson, access: Access): Promise<{ id: string }> {
    const today = this.clock.today();
    const birthDate = possibleBirth(newcomer.personal.birthDate, today);
    const sectionId = await this.#sectionFor(newcomer.sectionId, ageOn(birthDate.date, today));
    requireAccess(access, 'people.register', { sectionId });
    await requireOfferedItems(this.lists, newcomer.work);

    const id = randomUUID();
    const details = columnsOf({
      ...newcomer,
      personal: { ...newcomer.personal, birthDate },
    });
    return this.database.transaction(async () => {
      await this.database.connection
        .insert(person)
        .values({ ...details, id, learnerFrom: today, registeredAt: this.clock.now() });
      if (sectionId) await this.sectionPeriods.begin(id, sectionId, today);
      await this.audit.recordChange({
        action: 'people.learner_registered',
        recordType: 'people.person',
        recordId: id,
        personId: id,
        changes: {
          ...changesOf(details),
          ...changesBetween(null, { sectionId }, { sensitive: [] }),
        },
      });
      await this.family.begin(id, newcomer.family, access);
      await this.newcomers.registered(id);
      return { id };
    });
  }

  /**
   * Gives a Section to someone who was too young for one when they were registered: the one that fits
   * their age today. Call it in a transaction. Null if they are still too young.
   */
  async placeInSection({ id, birthDate }: PersonOnDay): Promise<string | null> {
    const today = this.clock.today();
    if (!birthDate) return null;
    const sectionId = await this.#sectionFor(undefined, ageOn(birthDate.date, today));
    if (!sectionId) return null;
    await this.sectionPeriods.begin(id, sectionId, today);
    await this.audit.recordChange({
      action: 'people.section_given',
      recordType: 'people.person',
      recordId: id,
      personId: id,
      changes: changesBetween(null, { sectionId }, { sensitive: [] }),
    });
    return sectionId;
  }

  /** The Section that was chosen, or else the one that fits the age. Null if they are too young. */
  async #sectionFor(chosen: string | undefined, age: number): Promise<string | null> {
    const fitting = sectionForAge(await this.sections.on(this.clock.today()), age);
    if (!chosen) return fitting?.id ?? null;
    const { id } = await this.sections.require(chosen);
    if (!fitting) {
      throw new ApiError(
        HttpStatus.BAD_REQUEST,
        'people.too_young_for_section',
        'Someone younger than the first Section has none',
        [{ path: 'sectionId', message: 'must be left out' }],
      );
    }
    return id;
  }
}

function possibleBirth(typed: RecordedDate, today: IsoDate): RecordedDate {
  const birthDate = recordBirth(typed, today);
  if (birthDate) return birthDate;
  throw new ApiError(
    HttpStatus.BAD_REQUEST,
    'people.birth_date_in_future',
    'Nobody can be born after today',
    [{ path: 'personal.birthDate', message: 'must not be in the future' }],
  );
}
