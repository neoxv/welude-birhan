import { randomUUID } from 'node:crypto';
import { HttpStatus, Inject, Injectable } from '@nestjs/common';
import type { Access } from '@wbssms/shared/access';
import { isMinor } from '@wbssms/shared/calendar';
import type { NewAs } from '@wbssms/shared/duplicates';
import type {
  Family as FamilyAnswer,
  GivenConsent,
  NewFamilyTie,
  Relatives,
} from '@wbssms/shared/family';
import type { NewConsent, NewFamily, Relative } from '@wbssms/shared/people';
import { and, desc, eq, exists, inArray, isNull, ne, or, type SQL, sql } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import { NoAccess } from '../../platform/access.ts';
import { ApiError } from '../../platform/api-error.ts';
import { Clock } from '../../platform/clock.ts';
import { Database } from '../../platform/database/database.ts';
import { violates } from '../../platform/database/violation.ts';
import { AuditTrail, changesBetween } from '../audit/index.ts';
import { Lists } from '../settings/index.ts';
import { knownColumns } from './completeness.ts';
import { Duplicates, type Reach } from './duplicates.ts';
import {
  lackingEssentials,
  requireAlive,
  requireGivenBy,
  requireGivenInLife,
  requireGiver,
} from './newcomer-rules.ts';
import { NameSearch } from './name-search.ts';
import { byName, OFFERED, People } from './people.ts';
import { birthDateOf, changesOf, columnsOfRelative } from './person-details.ts';
import { covers } from './section-periods.ts';
import { Standings } from './standings.ts';
import { consent, familyTie, person, sectionPeriod } from './tables.ts';

type Tie = Pick<
  typeof familyTie.$inferSelect,
  'id' | 'personId' | 'relativeId' | 'relationshipId' | 'isPrimaryGuardian'
>;

class ConnectedMeanwhile extends Error {}

interface JoinedTies {
  /** They are family of each other, so they cannot be one person. */
  isRelated: boolean;
  /** Ties to someone who has a tie to both records. Two people have one tie at most. */
  ending: Tie[];
  /** The tie to the primary guardian, by the id of the record. */
  guardians: ReadonlyMap<string, Tie>;
}

/** Who is related to whom, who is responsible for a child, and what those adults agreed to. */
@Injectable()
export class Family {
  constructor(
    @Inject(Database) private readonly database: Database,
    @Inject(Clock) private readonly clock: Clock,
    @Inject(AuditTrail) private readonly audit: AuditTrail,
    @Inject(Lists) private readonly lists: Lists,
    @Inject(People) private readonly people: People,
    @Inject(Duplicates) private readonly duplicates: Duplicates,
    @Inject(NameSearch) private readonly names: NameSearch,
    @Inject(Standings) private readonly standings: Standings,
  ) {}

  /**
   * The family of someone whose personal details the user may see. That covers the names of all
   * relatives, and the phones of those responsible, even if they belong to another Section or to
   * none. Anything more about a relative is in their own profile, under the usual rules.
   */
  async of(personId: string, access: Access): Promise<FamilyAnswer> {
    const { responsible, mutual } = await this.#relationships();
    const ties = await this.#tiesOf(personId);
    const given = await this.database.connection
      .select()
      .from(consent)
      .where(eq(consent.personId, personId))
      .orderBy(desc(consent.givenOn), desc(consent.recordedAt));
    // Someone may have given consent under a record that was joined with another one.
    const givers = await this.people.presentIds(given.map(({ givenBy }) => givenBy));
    const others = [...ties.flatMap((tie) => [tie.personId, tie.relativeId]), ...givers.values()];
    const phones = await this.#phonesOf(others);
    // Last, so that whoever is still there now was there before.
    const people = await this.people.stillThere([personId, ...others]);
    const deaths = await this.standings.deathsOf(others);

    // A birth date that is corrected can turn a parent on record into a child.
    const isResponsible = (tie: Tie) =>
      (tie.isPrimaryGuardian || responsible.includes(tie.relationshipId)) &&
      !isMinor(people.get(tie.relativeId)!.birthDate, this.clock.today());
    // Whoever changes the family is told of a death anyway, if they choose that person as guardian.
    const mayKnowOf = (id: string) =>
      access.may('basic_details.view', people.get(id)!) ||
      access.may('personal_details.edit', people.get(personId)!);
    const namesOf = (id: string) => {
      const { givenName, fatherName, grandfatherName } = people.get(id)!;
      return { givenName, fatherName, grandfatherName };
    };
    const shown = (tie: Tie, otherId: string) => ({
      ...namesOf(otherId),
      id: tie.id,
      personId: access.may('basic_details.view', people.get(otherId)!) ? otherId : null,
      relationshipId: tie.relationshipId,
      isPrimaryGuardian: tie.isPrimaryGuardian,
    });
    // Spouses and siblings are that to each other, whichever way round they were recorded.
    const isOfRelative = (tie: Tie) =>
      tie.relativeId === personId &&
      (tie.isPrimaryGuardian || !mutual.includes(tie.relationshipId));
    const sorted = <T extends { givenName: string; fatherName: string }>(list: T[]) =>
      list.sort((a, b) =>
        `${a.givenName} ${a.fatherName}`.localeCompare(`${b.givenName} ${b.fatherName}`, 'en'),
      );

    return {
      relatives: sorted(
        ties
          .filter((tie) => !isOfRelative(tie))
          .map((tie) => {
            const otherId = tie.personId === personId ? tie.relativeId : tie.personId;
            return {
              ...shown(tie, otherId),
              isResponsible: isResponsible(tie),
              phones: isResponsible(tie) ? phones.get(otherId)! : null,
              ...(mayKnowOf(otherId) && { hasDied: deaths.has(otherId) }),
            };
          }),
      ).sort((a, b) => Number(b.isPrimaryGuardian) - Number(a.isPrimaryGuardian)),
      dependants: sorted(ties.filter(isOfRelative).map((tie) => shown(tie, tie.personId))),
      consents: given.map(({ id, givenBy, method, givenOn }) => ({
        id,
        method,
        givenOn,
        givenBy: namesOf(givers.get(givenBy)!),
      })),
    };
  }

  /**
   * Logs that the user sees the details of the guardians of children, with an entry for each child.
   * Whoever sees a guardian sees that of all children the guardian looks after; whoever sees a family
   * also sees the guardians of the person themselves.
   */
  async recordGuardianView(
    seenIds: string | readonly string[],
    seen: 'as guardian' | 'with family',
  ): Promise<void> {
    const ids = new Set([seenIds].flat());
    const { responsible } = await this.#relationships();
    const ties = (await this.#tiesOf(...ids)).filter(
      (tie) =>
        (tie.isPrimaryGuardian || responsible.includes(tie.relationshipId)) &&
        (ids.has(tie.relativeId) || seen === 'with family'),
    );
    const concerned = await this.people.byIds([...new Set(ties.map((tie) => tie.personId))]);
    await this.audit.recordEvents(
      [...concerned.values()]
        .filter(({ birthDate }) => isMinor(birthDate, this.clock.today()))
        .map(({ id }) => ({
          action: 'family.guardian_viewed',
          recordType: 'people.person',
          recordId: id,
          personId: id,
        })),
    );
  }

  /**
   * People with this name whom the user may choose as a relative, the best matches first. Of the
   * parents and guardians outside the user's Sections it tells only names and phones, as a family
   * does. Showing the phone of a child's guardian is logged, like any view of one.
   */
  async candidates(name: string, access: Access): Promise<Relatives> {
    const day = this.clock.today();
    const named = await this.names.find(name);
    if (!named) return { items: [] };
    const found = await this.database.connection
      .select({ id: person.id, phones: person.phones })
      .from(person)
      .leftJoin(sectionPeriod, and(eq(sectionPeriod.personId, person.id), covers(day)))
      .where(and(named.matches, await this.#withinReach(access)))
      .orderBy(named.distance, ...byName)
      .limit(OFFERED);
    const people = await this.people.stillThere(found.map(({ id }) => id));
    const items = found.map(({ id, phones }) => {
      const { givenName, fatherName, grandfatherName, sectionId, birthDate } = people.get(id)!;
      return {
        ...{ id, givenName, fatherName, grandfatherName },
        sectionId: access.may('basic_details.view', { sectionId }) ? sectionId : null,
        phones: isMinor(birthDate, day) ? [] : phones,
      };
    });
    for (const { id, phones: shown } of items) {
      if (shown.length > 0) await this.recordGuardianView(id, 'as guardian');
    }
    return { items };
  }

  /**
   * Records the family of a newcomer, and gives the id of the guardian, if there is one. Call it in
   * the transaction that records them.
   */
  async begin(personId: string, family: NewFamily, access: Access): Promise<string | undefined> {
    requireGiver(family);
    let guardianId: string | undefined;
    const { guardian, consent: given } = family;
    if (guardian) {
      const relationshipId = guardian.relationshipId ?? (await this.#relationships()).guardian;
      guardianId = await this.#connect(
        personId,
        { ...guardian, relationshipId, isPrimaryGuardian: true },
        access,
      );
      if (given) await this.#saveConsent(personId, guardianId, given);
    }
    await this.requireEssentials(personId);
    return guardianId;
  }

  /** Connects a relative to a person whom the user may edit. */
  async add(personId: string, tie: NewFamilyTie, access: Access): Promise<void> {
    const { relative } = tie;
    const connect = async () => {
      const relativeId = await this.#connect(personId, tie, access);
      await this.requireEssentials(personId);
      return relativeId;
    };
    if (relative.kind !== 'new') {
      await this.database.transaction(connect);
      return;
    }
    await this.duplicates.recording(async () => {
      const known = await this.duplicates.known();
      const relativeId = await connect();
      await this.duplicates.requireDecisions(known, [
        this.newRelative(relativeId, relative, 'relative', access),
      ]);
    });
  }

  /** A relative who has just been recorded, for `Duplicates.requireDecisions`. */
  newRelative(
    id: string,
    { notDuplicateOf, ...relative }: Extract<Relative, { kind: 'new' }>,
    path: string,
    access: Access,
  ) {
    const someone = { ...relative, birthDate: null, guardianPhones: [] };
    return { id, someone, notDuplicateOf, path, reach: this.reach('relative', access) };
  }

  /**
   * Which people the user may be shown as possible duplicates: of a new Learner, those whose profile
   * they may open, and of a new relative, those whom they may choose instead. No child is shown as
   * only a relative, for the phones of children are not.
   */
  reach(as: NewAs, access: Access): Reach {
    return async (ids) => {
      // Asked also about nobody, or a quicker answer would tell that nobody hidden is alike.
      const asked = ids.length > 0 ? ids : [randomUUID()];
      const reached = await this.database.connection
        .select({
          id: person.id,
          sectionId: sectionPeriod.sectionId,
          birthDate: person.birthDate,
          birthDatePrecision: person.birthDatePrecision,
        })
        .from(person)
        .leftJoin(
          sectionPeriod,
          and(eq(sectionPeriod.personId, person.id), covers(this.clock.today())),
        )
        .where(
          and(
            inArray(person.id, asked),
            as === 'relative' ? await this.#withinReach(access) : inOneOf(access),
          ),
        );
      const today = this.clock.today();
      const extents = new Map<string, 'all' | 'as_relative'>();
      for (const { id, sectionId, ...birth } of reached) {
        if (access.may('personal_details.view', { sectionId })) extents.set(id, 'all');
        else if (!isMinor(birthDateOf(birth), today)) extents.set(id, 'as_relative');
      }
      return extents;
    };
  }

  /** The phones of a guardian on record, if the user may choose them. */
  async phonesOfChosen(id: string, access: Access): Promise<string[]> {
    await this.requireReach(id, 'relative', access);
    return (await this.#phonesOf([id])).get(id) ?? [];
  }

  /** Refuses the request if the user may not be shown this person. */
  async requireReach(id: string, as: NewAs, access: Access): Promise<void> {
    if ((await this.reach(as, access)([id])).has(id)) return;
    if (access.sections('personal_details.view') === 'all') await this.people.require(id);
    // The same answer whether or not there is such a person. The log knows.
    const isReal = (await this.people.byIds([id])).has(id);
    throw new NoAccess(['personal_details.view'], isReal ? id : undefined);
  }

  /** Makes a relative responsible for the person, in place of the present primary guardian. */
  async makePrimaryGuardian(personId: string, tieId: string): Promise<void> {
    await this.#change(personId, tieId, async (tie) => {
      if (tie.isPrimaryGuardian) return;
      const relativeId = tie.personId === personId ? tie.relativeId : tie.personId;
      await this.#requireAdult(relativeId);
      await this.#requireAlive(relativeId);
      await this.#promote(personId, tie);
    });
  }

  /**
   * Gives someone on record the primary guardian that an import names, in place of the present one.
   * If this is their parent or guardian already, the relationship stays as it is recorded. For
   * `MassRegistration`, which has locked the person and asked the rules.
   */
  async giveGuardian(
    personId: string,
    relativeId: string,
    relationshipId: string | null | undefined,
  ): Promise<void> {
    const tie = (await this.#tiesOf(personId)).find((each) => each.relativeId === relativeId);
    if (tie?.isPrimaryGuardian) return;
    if (tie) {
      await this.#promote(personId, tie);
      return;
    }
    await this.#replacePrimaryGuardian(personId);
    await this.#save({
      ...{ personId, relativeId, isPrimaryGuardian: true },
      relationshipId: relationshipId ?? (await this.#relationships()).guardian,
    });
  }

  /** Makes the relative of this tie the primary guardian. */
  async #promote(personId: string, tie: Tie): Promise<void> {
    await this.#end(tie);
    await this.#replacePrimaryGuardian(personId);
    await this.#save({
      personId,
      relativeId: tie.personId === personId ? tie.relativeId : tie.personId,
      relationshipId: tie.relationshipId,
      isPrimaryGuardian: true,
    });
  }

  /** Ends a tie. It stays on record, but is not shown any more. */
  async remove(personId: string, tieId: string): Promise<void> {
    await this.#change(personId, tieId, (tie) => this.#end(tie));
  }

  /** Records that a parent or guardian gave consent. */
  async consent(personId: string, { tieId, ...given }: GivenConsent): Promise<void> {
    const { responsible } = await this.#relationships();
    await this.#change(personId, tieId, async (tie) => {
      if (
        tie.personId !== personId ||
        !(tie.isPrimaryGuardian || responsible.includes(tie.relationshipId))
      ) {
        throw new ApiError(
          HttpStatus.BAD_REQUEST,
          'family.not_responsible',
          'Only a parent or guardian can give consent',
        );
      }
      await this.#requireAdult(tie.relativeId);
      await this.#saveConsent(personId, tie.relativeId, given);
    });
  }

  /**
   * Refuses the request if someone would be left without what everyone needs: a guardian under 18,
   * and one phone, of their own or of the primary guardian. Call it in the transaction of any change
   * to a birth date, a phone or a guardian, once it is made: for the person, and for everyone whose
   * primary guardian they are.
   */
  async requireEssentials(personId: string): Promise<void> {
    const [known] = await this.database.connection
      .select(knownColumns())
      .from(person)
      .where(eq(person.id, personId));
    const [lacking] = lackingEssentials(known!, this.clock.today());
    if (lacking) throw lacking;
  }

  /**
   * Refuses the request if someone looks after others and is not an adult. Call it in the transaction
   * that records a birth date for someone who had none, once the person is locked.
   */
  async requireAdultIfResponsible(personId: string): Promise<void> {
    const { birthDate } = await this.people.require(personId);
    if (!isMinor(birthDate, this.clock.today())) return;
    if ((await this.#lookedAfterBy(personId)).length === 0) return;
    throw new ApiError(
      HttpStatus.BAD_REQUEST,
      'family.guardian_too_young',
      'The person is a parent or guardian, who must be 18 or older',
      [{ path: 'personal.birthDate', message: 'must be that of an adult' }],
    );
  }

  /**
   * Makes changes to this person, and to anyone connected with them, wait for the end of the
   * transaction. Call it before reading what a change to their birth date or phones depends on. If
   * the change is to connect them with someone else on record, say so with `others`.
   */
  async lockWithRelatives(personId: string, ...others: string[]): Promise<void> {
    await this.#lockAround([personId], others);
  }

  /** Locks these people, everyone connected with them, and the others. */
  async #lockAround(people: readonly string[], others: readonly string[] = []): Promise<void> {
    // There is nothing to lock of an id that belongs to nobody.
    const known = await this.people.presentIds([...people, ...others]);
    const asked = [...known.keys()];
    const around = async () => {
      const ids = [...asked];
      for (const id of people) {
        ids.push(...(await this.#tiesOf(id)).flatMap((tie) => [tie.personId, tie.relativeId]));
      }
      return ids;
    };
    for (let ids = await around(); ; ids = await around()) {
      try {
        // Locks are given back when the part of a transaction in which they were taken fails.
        await this.database.transaction(async () => {
          const locked = await this.people.lockPresent(ids);
          // Someone may have been connected while this waited, or joined with another record. To lock
          // them as well would be out of order, so begin again. Once the person is locked, nobody
          // else can be connected.
          const all = [...ids, ...(await around())];
          if (all.some((id) => !locked.has(id))) throw new ConnectedMeanwhile();
        });
        return;
      } catch (error) {
        if (!(error instanceof ConnectedMeanwhile)) throw error;
        const present = await this.people.presentIds(asked);
        // Of someone asked for who is in another record now, `lock` says so.
        if (asked.some((id) => present.get(id) !== id)) await this.people.lock(...asked);
      }
    }
  }

  /**
   * Refuses a change to someone's birth date or phones that does not fit what they are to others: a
   * parent or guardian stays an adult, and everyone keeps their essentials. Call it once the change
   * is made, in its transaction, which began with `lockWithRelatives`.
   */
  async requireFitting(personId: string): Promise<void> {
    const { birthDate } = await this.people.require(personId);
    const lookedAfter = await this.#lookedAfterBy(personId);
    if (lookedAfter.length > 0 && isMinor(birthDate, this.clock.today())) {
      throw new ApiError(
        HttpStatus.BAD_REQUEST,
        'family.guardian_under_18',
        'The person is on record as a parent or guardian, who must be 18 or older',
        [{ path: 'changes.birthDate', message: 'must be that of an adult' }],
      );
    }
    await this.requireEssentials(personId);
    for (const tie of lookedAfter) {
      if (!tie.isPrimaryGuardian) continue;
      try {
        await this.requireEssentials(tie.personId);
      } catch (error) {
        if (!(error instanceof ApiError) || error.code !== 'family.phone_missing') throw error;
        // What is missing is a detail of someone else than the person who is being changed.
        throw new ApiError(
          HttpStatus.BAD_REQUEST,
          'family.phone_of_guardian',
          'Someone whose primary guardian this is has no other phone',
          [{ path: 'changes.phones.0', message: 'must be there' }],
        );
      }
    }
  }

  /** Connects two people and gives the id of the relative, who may be new. */
  async #connect(
    personId: string,
    { relative, relationshipId, isPrimaryGuardian }: NewFamilyTie,
    access: Access,
  ): Promise<string> {
    await this.lists.require('relationships', relationshipId);
    const relativeId =
      relative.kind === 'new'
        ? await this.#addPerson(relative)
        : await this.#choose(relative.id, personId, access);
    await this.people.lock(personId, relativeId);
    const { responsible } = await this.#relationships();
    if (isPrimaryGuardian || responsible.includes(relationshipId)) {
      await this.#requireAdult(relativeId);
    }
    if (isPrimaryGuardian) {
      await this.#requireAlive(relativeId);
      await this.#replacePrimaryGuardian(personId);
    }
    await this.#save({ personId, relativeId, relationshipId, isPrimaryGuardian });
    return relativeId;
  }

  /** Someone on record, if the user may choose them. */
  async #choose(id: string, personId: string, access: Access): Promise<string> {
    if (id === personId) {
      throw new ApiError(
        HttpStatus.BAD_REQUEST,
        'family.own_relative',
        'Nobody can be their own relative',
      );
    }
    if (access.sections('personal_details.view') === 'all')
      return (await this.people.require(id)).id;
    const [reached] = await this.database.connection
      .select({ id: person.id })
      .from(person)
      .leftJoin(
        sectionPeriod,
        and(eq(sectionPeriod.personId, person.id), covers(this.clock.today())),
      )
      .where(and(eq(person.id, id), await this.#withinReach(access)));
    if (!reached) {
      // The same answer whether or not there is such a person. The log knows.
      const isReal = (await this.people.byIds([id])).has(id);
      throw new NoAccess(['personal_details.view'], isReal ? id : undefined);
    }
    return id;
  }

  /**
   * The people whom the user may choose as relatives: those whose personal details they may see, and
   * the parents and guardians they see through those, who often belong to no Section.
   */
  async #withinReach(access: Access): Promise<SQL | undefined> {
    const sections = access.sections('personal_details.view');
    if (sections === 'all') return undefined;
    const { responsible } = await this.#relationships();
    const childPeriod = alias(sectionPeriod, 'child_period');
    const day = this.clock.today();
    return or(
      inArray(sectionPeriod.sectionId, sections),
      exists(
        this.database.connection
          .select({ found: sql`1` })
          .from(familyTie)
          .innerJoin(
            childPeriod,
            and(eq(childPeriod.personId, familyTie.personId), covers(day, childPeriod)),
          )
          .where(
            and(
              eq(familyTie.relativeId, person.id),
              isNull(familyTie.endedAt),
              or(familyTie.isPrimaryGuardian, inArray(familyTie.relationshipId, responsible)),
              inArray(childPeriod.sectionId, sections),
            ),
          ),
      ),
    );
  }

  async #addPerson(relative: Extract<Relative, { kind: 'new' }>): Promise<string> {
    const id = randomUUID();
    const details = columnsOfRelative(relative);
    await this.database.connection
      .insert(person)
      .values({ ...details, id, learnerFrom: null, registeredAt: this.clock.now() });
    await this.audit.recordChange({
      action: 'family.relative_added',
      recordType: 'people.person',
      recordId: id,
      personId: id,
      changes: changesOf(details),
    });
    return id;
  }

  /** Changes something about a tie, while nobody else changes the family of either person. */
  async #change(personId: string, tieId: string, change: (tie: Tie) => Promise<void>) {
    const { mutual } = await this.#relationships();
    await this.database.transaction(async () => {
      const find = async () => (await this.#tiesOf(personId)).find(({ id }) => id === tieId);
      const seen = await find();
      if (seen) await this.people.lock(seen.personId, seen.relativeId);
      const tie = seen && (await find());
      // A child's guardians are changed with the child, not with the guardian.
      const isOwn =
        tie?.personId === personId ||
        (tie && !tie.isPrimaryGuardian && mutual.includes(tie.relationshipId));
      if (!tie || !isOwn) {
        throw new ApiError(
          HttpStatus.NOT_FOUND,
          'family.tie_not_found',
          'The person has no such relative',
        );
      }
      await change(tie);
      await this.requireEssentials(personId);
    });
  }

  async #requireAdult(id: string): Promise<void> {
    const { birthDate } = await this.people.require(id);
    if (isMinor(birthDate, this.clock.today())) {
      throw new ApiError(
        HttpStatus.BAD_REQUEST,
        'family.guardian_too_young',
        'A parent or guardian must be 18 or older',
      );
    }
  }

  async #requireAlive(id: string): Promise<void> {
    requireAlive((await this.standings.deathsOf([id])).get(id));
  }

  /** The present primary guardian, if any, stays a relative like the others. */
  async #replacePrimaryGuardian(personId: string): Promise<void> {
    const present = (await this.#tiesOf(personId)).find(
      (tie) => tie.personId === personId && tie.isPrimaryGuardian,
    );
    if (!present) return;
    await this.#end(present);
    await this.#save({ ...present, isPrimaryGuardian: false });
  }

  async #save(tie: Omit<Tie, 'id'>): Promise<void> {
    const { personId, relativeId, relationshipId, isPrimaryGuardian } = tie;
    const id = randomUUID();
    const details = { personId, relativeId, relationshipId, isPrimaryGuardian };
    try {
      await this.database.connection
        .insert(familyTie)
        .values({ ...details, id, addedAt: this.clock.now() });
    } catch (error) {
      if (!violates(error, 'family_tie_once')) throw error;
      throw new ApiError(
        HttpStatus.CONFLICT,
        'family.already_tied',
        'These two people are related already, one way or the other',
      );
    }
    await this.#log('family.tie_added', id, null, details);
  }

  async #end({ id, ...details }: Tie): Promise<void> {
    await this.database.connection
      .update(familyTie)
      .set({ endedAt: this.clock.now() })
      .where(eq(familyTie.id, id));
    await this.#log('family.tie_ended', id, details, null);
  }

  /** The tie is about two people, so each has an entry. What they are to each other is personal. */
  async #log(
    action: 'family.tie_added' | 'family.tie_ended',
    tieId: string,
    before: Omit<Tie, 'id'> | null,
    after: Omit<Tie, 'id'> | null,
  ): Promise<void> {
    const { personId, relativeId } = (before ?? after)!;
    const logged = (tie: Omit<Tie, 'id'> | null) =>
      tie && { relationshipId: tie.relationshipId, isPrimaryGuardian: tie.isPrimaryGuardian };
    for (const concerned of [personId, relativeId]) {
      await this.audit.recordChange({
        action,
        recordType: 'family.tie',
        recordId: tieId,
        personId: concerned,
        changes: changesBetween(logged(before), logged(after), { sensitive: ['relationshipId'] }),
      });
    }
  }

  async #saveConsent(personId: string, givenBy: string, given: NewConsent): Promise<void> {
    requireGivenBy(this.clock.today(), given.givenOn);
    requireGivenInLife((await this.standings.deathsOf([givenBy])).get(givenBy), given.givenOn);
    const id = randomUUID();
    const details = { givenBy, method: given.method, givenOn: given.givenOn };
    await this.database.connection
      .insert(consent)
      .values({ ...details, id, personId, recordedAt: this.clock.now() });
    await this.audit.recordChange({
      action: 'family.consent_recorded',
      recordType: 'family.consent',
      recordId: id,
      personId,
      changes: changesBetween(null, details, { sensitive: 'all' }),
    });
  }

  /**
   * What joining these two records does to their ties. It is the same whichever record is kept:
   * where both are tied to the same relative, the tie that says more goes on.
   */
  async joining(one: string, other: string): Promise<JoinedTies> {
    const { responsible } = await this.#relationships();
    const [ofOne, ofOther] = [await this.#tiesOf(one), await this.#tiesOf(other)];
    const isBetween = (tie: Tie) => ofOther.some(({ id }) => id === tie.id);
    if (ofOne.some(isBetween)) return { isRelated: true, ending: [], guardians: new Map() };

    const weightOf = (tie: Tie) =>
      tie.isPrimaryGuardian ? 2 : Number(responsible.includes(tie.relationshipId));
    const ending = ofOne.flatMap((tie) => {
      const relative = tie.personId === one ? tie.relativeId : tie.personId;
      const double = ofOther.find((its) => [its.personId, its.relativeId].includes(relative));
      if (!double) return [];
      const [less] = [tie, double].sort(
        (a, b) => weightOf(a) - weightOf(b) || (a.id < b.id ? 1 : -1),
      );
      return [less!];
    });
    const isEnding = (tie: Tie) => ending.some(({ id }) => id === tie.id);
    const guardians = new Map(
      [...ofOne, ...ofOther]
        .filter((tie) => tie.isPrimaryGuardian && !isEnding(tie))
        .filter((tie) => tie.personId === one || tie.personId === other)
        .map((tie) => [tie.personId, tie]),
    );
    return { isRelated: false, ending, guardians };
  }

  /**
   * Lets two records of one person be joined: until the transaction ends, nobody else changes them,
   * anyone connected with them, or who is on record. Call it once the register is locked.
   */
  async lockToJoin(one: string, other: string): Promise<void> {
    await this.#lockAround([one, other]);
  }

  /**
   * Gives the ties and consents of one record to another of the same person. `guardianOf` says whose
   * primary guardian goes on, if both have one. The other stays a relative.
   */
  async join(from: string, to: string, guardianOf: string | null): Promise<void> {
    const { ending, guardians } = await this.joining(from, to);
    for (const tie of ending) await this.#end(tie);
    const demoted = guardians.size === 2 && guardians.get(guardianOf === from ? to : from);
    if (demoted) await this.#end(demoted);

    const { connection } = this.database;
    // What was said between the two, before anyone knew that they are one, stays as it was.
    await connection
      .update(familyTie)
      .set({ personId: to })
      .where(and(eq(familyTie.personId, from), ne(familyTie.relativeId, to)));
    await connection
      .update(familyTie)
      .set({ relativeId: to })
      .where(and(eq(familyTie.relativeId, from), ne(familyTie.personId, to)));
    await connection
      .update(consent)
      .set({ personId: to })
      .where(and(eq(consent.personId, from), ne(consent.givenBy, to)));
    await connection
      .update(consent)
      .set({ givenBy: to })
      .where(and(eq(consent.givenBy, from), ne(consent.personId, to)));
    if (demoted) await this.#save({ ...demoted, personId: to, isPrimaryGuardian: false });
  }

  /** The ties to those for whom this person is responsible, as their parent or guardian. */
  async #lookedAfterBy(personId: string): Promise<Tie[]> {
    const { responsible } = await this.#relationships();
    return (await this.#tiesOf(personId)).filter(
      (tie) =>
        tie.relativeId === personId &&
        (tie.isPrimaryGuardian || responsible.includes(tie.relationshipId)),
    );
  }

  /** The present ties of these people, in both directions. */
  #tiesOf(...personIds: string[]): Promise<Tie[]> {
    return this.database.connection
      .select({
        id: familyTie.id,
        personId: familyTie.personId,
        relativeId: familyTie.relativeId,
        relationshipId: familyTie.relationshipId,
        isPrimaryGuardian: familyTie.isPrimaryGuardian,
      })
      .from(familyTie)
      .where(
        and(
          or(inArray(familyTie.personId, personIds), inArray(familyTie.relativeId, personIds)),
          isNull(familyTie.endedAt),
        ),
      );
  }

  async #phonesOf(ids: string[]): Promise<Map<string, string[]>> {
    const rows = await this.database.connection
      .select({ id: person.id, phones: person.phones })
      .from(person)
      .where(inArray(person.id, ids));
    return new Map(rows.map(({ id, phones }) => [id, phones]));
  }

  /** The relationships that rules know: they are fixed, so an administrator cannot retire them. */
  async #relationships() {
    const { relationships } = await this.lists.all();
    const idOf = (code: string) => relationships.find((item) => item.code === code)!.id;
    return {
      guardian: idOf('guardian'),
      /** Of these, the relative looks after the person, primary guardian or not. */
      responsible: [idOf('guardian'), idOf('parent')],
      mutual: [idOf('spouse'), idOf('sibling')],
    };
  }
}

/** People whose personal details the user may see by their own Section. */
function inOneOf(access: Access): SQL | undefined {
  const sections = access.sections('personal_details.view');
  return sections === 'all' ? undefined : inArray(sectionPeriod.sectionId, sections);
}
