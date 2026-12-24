import { HttpStatus, Inject, Injectable } from '@nestjs/common';
import type { Access } from '@wbssms/shared/access';
import {
  daysAfter,
  type IsoDate,
  isMinor,
  type RecordedDate,
  turns18,
  yearsBefore,
} from '@wbssms/shared/calendar';
import { and, eq, gte, lt, max } from 'drizzle-orm';
import { ApiError } from '../../platform/api-error.ts';
import { Clock } from '../../platform/clock.ts';
import { DailyJobs } from '../../platform/daily-jobs.ts';
import { Database } from '../../platform/database/database.ts';
import { SafeLogger } from '../../platform/safe-log.ts';
import { isReplaced } from '../../platform/database/periods.ts';
import { AuditTrail, changesBetween } from '../audit/index.ts';
import { People, PeopleByAge, Standings } from '../people/index.ts';
import { hasLeft } from './form-rules.ts';
import { Memberships } from './memberships.ts';
import { Periods } from './periods.ts';
import { statusPeriod } from './tables.ts';

/** Makes a Child who turns 18 a Candidate, and leaves the Status and everything else as it is. */
@Injectable()
export class ComingOfAge {
  readonly #logger = new SafeLogger('ComingOfAge');

  constructor(
    @Inject(Database) private readonly database: Database,
    @Inject(Clock) private readonly clock: Clock,
    @Inject(AuditTrail) private readonly audit: AuditTrail,
    @Inject(People) private readonly people: People,
    @Inject(PeopleByAge) private readonly peopleByAge: PeopleByAge,
    @Inject(Memberships) private readonly memberships: Memberships,
    @Inject(Periods) private readonly periods: Periods,
    @Inject(Standings) standings: Standings,
    @Inject(DailyJobs) jobs: DailyJobs,
  ) {
    standings.onBirthCorrected((personId) => this.#takeBack(personId));
    jobs.register('coming of age', () => this.#changeAll());
  }

  /** The daily job. Whoever turned 18 while it did not run is changed as well, from the birthday on. */
  async #changeAll(): Promise<void> {
    const day = this.clock.today();
    const children = await this.peopleByAge.membersBornBy(yearsBefore(day, 18), {
      ...{ day, categories: ['child'], sections: 'all' },
    });
    let failures = 0;
    for (const { id, birthDate } of children) {
      // Only an officer can judge an approximate date.
      if (birthDate?.precision !== 'day') continue;
      try {
        await this.#change(id);
      } catch (error) {
        // One person with a problem must not keep the others from becoming Candidates.
        this.#logger.error(error);
        failures += 1;
      }
    }
    if (failures > 0) throw new Error(`Children who could not be made Candidates: ${failures}`);
  }

  /** Asks again under a lock, because an officer or another copy of the API may have been faster. */
  async #change(personId: string): Promise<void> {
    await this.database.transaction(async () => {
      await this.people.lock(personId);
      const { birthDate } = await this.people.require(personId);
      const present = await this.memberships.current(personId);
      if (!birthDate || birthDate.precision !== 'day') return;
      if (present?.category !== 'child' || present.status === 'terminated') return;
      if (isMinor(birthDate, this.clock.today())) return;
      await this.#makeCandidate(present, await this.#adultSince(birthDate, present));
    });
  }

  /**
   * An officer makes a Child a Candidate, for whom the job does not: someone whose exact birth date
   * nobody knows, but who is 18 even if it is the last possible one. The change dates from today,
   * because there is no birthday that it could date from. If somebody has found out the exact date in
   * the meantime, the change is the one that the job would make.
   */
  async confirm(personId: string, access: Access): Promise<void> {
    await this.database.transaction(async () => {
      await this.people.lock(personId);
      const { birthDate } = await this.people.requireFor(access, 'people.register', personId);
      const present = await this.memberships.current(personId);
      if (present?.category !== 'child') {
        throw new ApiError(
          HttpStatus.CONFLICT,
          'membership.not_a_child',
          'Only a Member with the Category Child becomes a Candidate by turning 18',
        );
      }
      if (present.status === 'terminated') throw hasLeft();
      if (!birthDate || isMinor(birthDate, this.clock.today())) {
        throw new ApiError(
          HttpStatus.CONFLICT,
          'membership.perhaps_not_18',
          'The birth date leaves open that the person is under 18',
        );
      }
      await this.#makeCandidate(
        present,
        birthDate.precision === 'day'
          ? await this.#adultSince(birthDate, present)
          : this.clock.today(),
      );
    });
  }

  /**
   * Makes a Candidate a Child again if the corrected birth date no longer shows that they are 18. No
   * paper made them a Candidate, so none is needed to take it back. Once a decision has followed, it
   * was made about a Candidate, and an officer has to look at it: they are on the list of ages.
   */
  async #takeBack(personId: string): Promise<void> {
    const present = await this.memberships.current(personId);
    if (!present || !(await this.memberships.cameByAge([personId])).has(personId)) return;
    const { birthDate } = await this.people.require(personId);
    if (!birthDate || !isMinor(birthDate, this.clock.today())) return;
    const followed = (await this.periods.statuses(present.id)).some(
      (period) =>
        !isReplaced(period) && period.decisionId && period.changedOn > present.categorySince,
    );
    if (followed) return;
    const child = await this.periods.takeBackComingOfAge(present.id);
    await this.audit.recordChange({
      action: 'membership.category_changed',
      recordType: 'membership.membership',
      recordId: present.id,
      personId,
      changes: changesBetween(
        { category: present.category, categorySince: present.categorySince },
        { category: child.category, categorySince: child.startsOn },
        { sensitive: 'all' },
      ),
    });
  }

  /** The first day as an adult Member, for an exact birth date. */
  async #adultSince(
    birthDate: RecordedDate,
    present: { id: string; categorySince: IsoDate },
  ): Promise<IsoDate> {
    const birthday = turns18(birthDate).latest;
    const returnedOn = await this.#returnedAfter(birthday, present.id);
    return latestOf(birthday, present.categorySince, returnedOn);
  }

  async #makeCandidate(
    present: { id: string; personId: string; categorySince: IsoDate },
    startsOn: IsoDate,
  ): Promise<void> {
    await this.periods.setCategory(present.id, { category: 'candidate', startsOn }, 'age');
    await this.audit.recordChange({
      action: 'membership.category_changed',
      recordType: 'membership.membership',
      recordId: present.id,
      personId: present.personId,
      changes: changesBetween(
        { category: 'child', categorySince: present.categorySince },
        { category: 'candidate', categorySince: startsOn },
        { sensitive: 'all' },
      ),
    });
  }

  /**
   * The day of coming back for someone who had left the school on that day or later. A return that is
   * only planned does not count, because until then the person is still here.
   */
  async #returnedAfter(day: IsoDate, membershipId: string): Promise<IsoDate | null> {
    const [left] = await this.database.connection
      .select({ until: max(statusPeriod.endsOn) })
      .from(statusPeriod)
      .where(
        and(
          eq(statusPeriod.membershipId, membershipId),
          eq(statusPeriod.status, 'terminated'),
          gte(statusPeriod.endsOn, statusPeriod.startsOn),
          gte(statusPeriod.endsOn, day),
          lt(statusPeriod.endsOn, this.clock.today()),
        ),
      );
    return left?.until ? daysAfter(left.until, 1) : null;
  }
}

/** Dates are texts that sort by time. */
const latestOf = (...days: (IsoDate | null)[]): IsoDate => days.filter(Boolean).sort().at(-1)!;
