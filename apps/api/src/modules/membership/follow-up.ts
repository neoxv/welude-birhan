import { Inject, Injectable } from '@nestjs/common';
import type { Access } from '@wbssms/shared/access';
import { daysAfter, isApproximate, isMinor, mayBe18BornBy, turns18 } from '@wbssms/shared/calendar';
import {
  type AgesUnlikeCategory,
  type BirthDatesToReview,
  type ChildrenWithoutGuardian,
  type PeopleOutsideSection,
  type PeopleTurned18,
  PROBATION_NOTICE_DAYS,
  type ProbationsEnding,
} from '@wbssms/shared/follow-up';
import type { Category } from '@wbssms/shared/standing';
import { and, eq, inArray, isNull, lte, sql } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import { Clock } from '../../platform/clock.ts';
import { coversDay } from '../../platform/database/covers-day.ts';
import { Database } from '../../platform/database/database.ts';
import { People, PeopleByAge, type PersonOnDay } from '../people/index.ts';
import { fitsCategory, youngBornAfter } from './form-rules.ts';
import { Memberships } from './memberships.ts';
import { membership, statusPeriod } from './tables.ts';

const PAGE_SIZE = 50;

/** Those who still owe a Permanent Form. */
const BEFORE_REGULAR: readonly Category[] = ['child', 'candidate'];

/**
 * Who needs something from an officer today. Each list is worked out when it is asked for, and holds
 * nobody outside the Sections in which the user may read it.
 */
@Injectable()
export class FollowUp {
  constructor(
    @Inject(Database) private readonly database: Database,
    @Inject(Clock) private readonly clock: Clock,
    @Inject(People) private readonly people: People,
    @Inject(PeopleByAge) private readonly peopleByAge: PeopleByAge,
    @Inject(Memberships) private readonly memberships: Memberships,
  ) {}

  /**
   * Members who are certainly 18 and owe a Permanent Form, because they turned 18 as a Member. An
   * adult who joins with a Temporary Form owes one too, but only at the end of the Probation. A
   * Candidate past Probation without one can only come from an old paper, and is listed.
   */
  async turned18(access: Access, page: number): Promise<Required<PeopleTurned18>> {
    const day = this.clock.today();
    const adults = (await this.#mayBe18(access, BEFORE_REGULAR)).filter(
      (person) => !isMinor(person.birthDate, day) && !needsReview(person),
    );
    const joinedOn = await this.#joinedOn(adults.map(({ id }) => id));
    const waiting = adults
      .filter(
        ({ id, birthDate, status }) =>
          isMinor(birthDate, joinedOn.get(id)!) || status !== 'probation',
      )
      .map((person) => ({
        ...person,
        turned18On: turns18(person.birthDate).latest,
        isApproximate: isApproximate(person.birthDate),
      }))
      .sort((one, other) => one.turned18On.localeCompare(other.turned18On));
    return pageOf(waiting, page);
  }

  /** Children whose approximate birth date leaves open that they are 18. The job passes them over. */
  async birthDates(access: Access, page: number): Promise<BirthDatesToReview> {
    const day = this.clock.today();
    const unsure = (await this.#mayBe18(access, ['child']))
      .filter((person) => needsReview(person) && turns18(person.birthDate).earliest <= day)
      .map((person) => ({ ...person, isCertainly18: !isMinor(person.birthDate, day) }))
      .sort((one, other) => Number(other.isCertainly18) - Number(one.isCertainly18));
    return pageOf(unsure, page);
  }

  /** Members who are too young for their Category. A Child who is too old is on the lists above. */
  async ages(access: Access, page: number): Promise<AgesUnlikeCategory> {
    const day = this.clock.today();
    const young = await this.peopleByAge.membersBornAfter(youngBornAfter(day), {
      ...{ day, sections: access.sections('follow_up.ages') },
    });
    const byAge = await this.memberships.cameByAge(young.map(({ id }) => id));
    const unlike = young.filter(
      ({ id, category, birthDate }) =>
        !fitsCategory({ category: category!, cameByAge: byAge.has(id) }, birthDate!, day),
    );
    return pageOf(unlike, page);
  }

  /** Children whom nobody on record can answer for, because their primary guardian has died. */
  async guardians(access: Access, page: number): Promise<ChildrenWithoutGuardian> {
    const sections = access.sections('follow_up.guardians');
    return pageOf(await this.peopleByAge.withoutGuardian(sections, this.clock.today()), page);
  }

  /** A Probation without a fixed length, as after the first semester, has no day to be reviewed on. */
  async probations(access: Access, page: number): Promise<ProbationsEnding> {
    const day = this.clock.today();
    const following = alias(statusPeriod, 'following');
    const ending = await this.database.connection
      .select({
        personId: membership.personId,
        probationEndsOn: statusPeriod.probationEndsOn,
        next: following.status,
      })
      .from(statusPeriod)
      .innerJoin(membership, eq(membership.id, statusPeriod.membershipId))
      .leftJoin(
        following,
        and(
          eq(following.membershipId, statusPeriod.membershipId),
          coversDay(following, sql`${statusPeriod.endsOn} + 1`),
        ),
      )
      .where(
        and(
          eq(statusPeriod.status, 'probation'),
          coversDay(statusPeriod, day),
          lte(statusPeriod.probationEndsOn, daysAfter(day, PROBATION_NOTICE_DAYS)),
        ),
      )
      .orderBy(statusPeriod.probationEndsOn, membership.memberNumber);
    const people = await this.people.stillThere(
      ending.map(({ personId }) => personId),
      day,
    );
    const visible = ending.flatMap(({ personId, next: status, ...ending }) => {
      const person = people.get(personId)!;
      if (!access.may('follow_up.probations', person)) return [];
      const probationEndsOn = ending.probationEndsOn!;
      // Only a Candidate's goes on until something ends it.
      const next = !status ? 'permanent_form' : status === 'active' ? 'active' : 'planned';
      return { ...person, probationEndsOn, isOverdue: probationEndsOn < day, next } as const;
    });
    return pageOf(visible, page);
  }

  /** Learners and Members whose age is not that of their Section. */
  async outsideSection(access: Access, page: number): Promise<PeopleOutsideSection> {
    const day = this.clock.today();
    const found = pageOf(
      await this.peopleByAge.outsideSection(access.sections('follow_up.sections'), day),
      page,
    );
    const people = await this.people.stillThere(
      found.items.map(({ id }) => id),
      day,
    );
    return { ...found, items: found.items.map((item) => ({ ...people.get(item.id)!, ...item })) };
  }

  /** Members of these Categories who are 18 or whose birth date leaves it open, and some others. */
  async #mayBe18(access: Access, categories: readonly Category[]): Promise<KnownPerson[]> {
    const day = this.clock.today();
    const found = await this.peopleByAge.membersBornBy(mayBe18BornBy(day), {
      ...{ day, categories, sections: access.sections('follow_up.turned_18') },
    });
    return found.filter((person): person is KnownPerson => person.birthDate !== null);
  }

  async #joinedOn(personIds: string[]): Promise<Map<string, string>> {
    if (personIds.length === 0) return new Map();
    const found = await this.database.connection
      .select({ personId: membership.personId, joinedOn: membership.joinedOn })
      .from(membership)
      .where(and(inArray(membership.personId, personIds), isNull(membership.mergedInto)));
    return new Map(found.map(({ personId, joinedOn }) => [personId, joinedOn]));
  }
}

type KnownPerson = PersonOnDay & { birthDate: NonNullable<PersonOnDay['birthDate']> };

/** Whether only an officer can say that this Member is 18. */
const needsReview = ({ category, birthDate }: KnownPerson): boolean =>
  category === 'child' && isApproximate(birthDate);

const pageOf = <T>(all: readonly T[], page: number) => ({
  items: all.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE),
  total: all.length,
  pageSize: PAGE_SIZE,
});
