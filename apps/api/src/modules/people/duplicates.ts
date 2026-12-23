import { randomUUID } from 'node:crypto';
import { HttpStatus, Inject, Injectable } from '@nestjs/common';
import type { DuplicateReason, PossibleDuplicates } from '@wbssms/shared/duplicates';
import { and, eq, isNull, or, sql } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import { ApiError } from '../../platform/api-error.ts';
import { Clock } from '../../platform/clock.ts';
import { Database } from '../../platform/database/database.ts';
import { AuditTrail } from '../audit/index.ts';
import { KnownPeople, type Match, type Someone } from './known-people.ts';
import { People } from './people.ts';
import { birthDateOf } from './person-details.ts';
import { familyTie, notDuplicate, person } from './tables.ts';

/** Which of these people the user may be shown. */
export type Reach = (ids: string[]) => Promise<ReadonlySet<string>>;

/** Someone who has just been recorded, and what was decided about the people they resemble. */
interface Newcomer {
  id: string;
  someone: Someone;
  /** People whom the officer saw and decided to be somebody else. */
  notDuplicateOf: string[];
  /** Where the newcomer is in the request, such as `relative`. Empty for the request itself. */
  path: string;
  reach: Reach;
}

/** Any number that nothing else locks. */
const REGISTER_LOCK = 120;

const guardian = alias(person, 'guardian');
const isPrimaryTie = and(
  eq(familyTie.personId, person.id),
  eq(familyTie.isPrimaryGuardian, true),
  isNull(familyTie.endedAt),
);

/** Finds people who may be on record already, and remembers what was decided about them. */
@Injectable()
export class Duplicates {
  constructor(
    @Inject(Database) private readonly database: Database,
    @Inject(Clock) private readonly clock: Clock,
    @Inject(AuditTrail) private readonly audit: AuditTrail,
    @Inject(People) private readonly people: People,
  ) {}

  /**
   * Everyone on record, to compare others with. In a transaction, nobody else can record anyone
   * until it ends. So call it there before anything is saved, and two officers who register the same
   * person at the same moment come one after the other.
   */
  async known(): Promise<KnownPeople> {
    if (this.database.inTransaction) {
      await this.database.connection.execute(sql`SELECT pg_advisory_xact_lock(${REGISTER_LOCK})`);
    }
    const rows = await this.database.connection
      .select({
        id: person.id,
        givenName: person.givenName,
        fatherName: person.fatherName,
        grandfatherName: person.grandfatherName,
        birthDate: person.birthDate,
        birthDatePrecision: person.birthDatePrecision,
        phones: person.phones,
        guardianPhones: guardian.phones,
      })
      .from(person)
      .leftJoin(familyTie, isPrimaryTie)
      .leftJoin(guardian, eq(guardian.id, familyTie.relativeId));
    const known = new KnownPeople();
    for (const row of rows) {
      known.add(row.id, {
        ...row,
        birthDate: birthDateOf(row),
        guardianPhones: row.guardianPhones ?? [],
      });
    }
    return known;
  }

  /**
   * Refuses the request unless the officer decided about everyone whom the newcomers resemble, and
   * remembers the decisions. Call it in the transaction that records them, with what `known` gave
   * before.
   *
   * Someone whom the officer may not see is not mentioned in any way, or the question would tell who
   * exists elsewhere. The pair is left open for a Records Officer who may see both.
   */
  async requireDecisions(known: KnownPeople, newcomers: Newcomer[]): Promise<void> {
    const found = [];
    for (const newcomer of newcomers) {
      const { id, someone } = newcomer;
      // Someone who was on record for another person is compared with the rest, as far as nobody did.
      const settled = known.get(id) ? await this.#settledOf(id) : new Set<string>();
      const matches = known.matchesOf(someone).filter((match) => !settled.has(match.id));
      const seen = await newcomer.reach(matches.map(({ id }) => id));
      const isOpen = matches.some(
        ({ id }) => seen.has(id) && !newcomer.notDuplicateOf.includes(id),
      );
      found.push({ newcomer, matches, seen, isOpen });
    }
    const open = found.filter(({ isOpen }) => isOpen);
    if (open.length > 0) {
      throw new ApiError(
        HttpStatus.CONFLICT,
        'duplicates.undecided',
        'Someone on record may be the same person',
        open.map(({ newcomer: { path } }) => ({
          path: path ? `${path}.notDuplicateOf` : 'notDuplicateOf',
          message: 'must have everyone who is alike and is somebody else',
        })),
      );
    }
    for (const { newcomer, matches, seen } of found) {
      for (const { id } of matches) {
        if (seen.has(id)) await this.#rememberNotDuplicate(newcomer.id, id);
        else await this.#leaveOpen(newcomer.id, id);
      }
      known.add(newcomer.id, newcomer.someone);
    }
  }

  /**
   * The people whom someone new resembles. It says nothing about any whom the user may not see. If
   * the newcomer is on record already (`onRecordAs`), they are compared by what is recorded about
   * them, and whoever is known to be somebody else is left out.
   */
  async find(someone: Someone, reach: Reach, onRecordAs?: string): Promise<PossibleDuplicates> {
    const settled = onRecordAs ? await this.#settledOf(onRecordAs) : new Set<string>();
    const known = await this.known();
    const onRecord = onRecordAs ? known.get(onRecordAs) : undefined;
    // As they will be saved: what is on record stays.
    const matches = known
      .matchesOf({
        ...someone,
        ...onRecord,
        birthDate: onRecord?.birthDate ?? someone.birthDate,
        phones: [...(onRecord?.phones ?? []), ...someone.phones],
        guardianPhones:
          someone.guardianPhones.length > 0
            ? someone.guardianPhones
            : (onRecord?.guardianPhones ?? []),
      })
      .filter((match) => !settled.has(match.id));
    const seen = await reach(matches.map(({ id }) => id));
    return { items: await this.#detailsOf(matches.filter(({ id }) => seen.has(id))) };
  }

  /** Logs that someone was not recorded again, because they are this person. */
  async recognise(personId: string): Promise<void> {
    await this.audit.recordEvent({
      action: 'duplicates.same_person',
      recordType: 'people.person',
      recordId: personId,
      personId,
    });
  }

  /**
   * Every two people on record who may be the same, without those who were decided about. Among them
   * are those left open by an officer who could not see the other person, and those who became alike
   * by a correction of their names, birth dates or phones. For users who may see the whole school.
   */
  async undecidedPairs(): Promise<{ ids: [string, string]; reasons: DuplicateReason[] }[]> {
    const known = await this.known();
    const decided = new Set(
      (await this.database.connection.select().from(notDuplicate)).map(
        ({ personId, otherId }) => `${personId} ${otherId}`,
      ),
    );
    return [...known.pairs()].filter(({ ids }) => !decided.has(ids.join(' ')));
  }

  async #detailsOf(matches: Match[]): Promise<PossibleDuplicates['items']> {
    const items: PossibleDuplicates['items'] = [];
    const summaries = await this.people.byIds(matches.map(({ id }) => id));
    for (const { id, reasons } of matches) {
      const [row] = await this.database.connection
        .select({ gender: person.gender, phones: person.phones, guardian })
        .from(person)
        .leftJoin(familyTie, isPrimaryTie)
        .leftJoin(guardian, eq(guardian.id, familyTie.relativeId))
        .where(eq(person.id, id));
      items.push({ ...summaries.get(id)!, ...row!, reasons });
    }
    return items;
  }

  /** Someone on record, and everyone who was found to be somebody else. */
  async #settledOf(id: string): Promise<Set<string>> {
    const pairs = await this.database.connection
      .select()
      .from(notDuplicate)
      .where(or(eq(notDuplicate.personId, id), eq(notDuplicate.otherId, id)));
    return new Set([id, ...pairs.flatMap(({ personId, otherId }) => [personId, otherId])]);
  }

  async #rememberNotDuplicate(newId: string, knownId: string): Promise<void> {
    const id = randomUUID();
    const [personId, otherId] = [newId, knownId].sort() as [string, string];
    await this.database.connection
      .insert(notDuplicate)
      .values({ id, personId, otherId, decidedAt: this.clock.now() });
    for (const concerned of [newId, knownId]) {
      await this.audit.recordChange({
        action: 'duplicates.not_duplicate',
        recordType: 'duplicates.decision',
        recordId: id,
        personId: concerned,
      });
    }
  }

  /** The two stay an undecided pair, for whoever may see both. */
  async #leaveOpen(newId: string, knownId: string): Promise<void> {
    for (const concerned of [newId, knownId]) {
      await this.audit.recordChange({
        action: 'duplicates.left_open',
        recordType: 'people.person',
        recordId: newId,
        personId: concerned,
      });
    }
  }
}
