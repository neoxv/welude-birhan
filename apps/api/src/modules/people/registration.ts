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
import { columnsOf, type DetailColumns, requireOfferedItems } from './person-details.ts';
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
  ) {}

  /**
   * Registers a newcomer as a Learner from today on. First come the checks, which change nothing;
   * then everything about the person is saved in one transaction, or nothing is.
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
        changes: changesOf(details, sectionId),
      });
      return { id };
    });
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

/** What the log keeps: which details were given, without their values, for all are personal. */
function changesOf(details: DetailColumns, sectionId: string | null) {
  const given = Object.fromEntries(
    Object.entries(details).filter(([, value]) => !Array.isArray(value) || value.length > 0),
  );
  return {
    ...changesBetween(null, given, { sensitive: 'all' }),
    ...changesBetween(null, { sectionId }, { sensitive: [] }),
  };
}
