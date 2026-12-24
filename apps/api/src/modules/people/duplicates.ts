import { randomUUID } from 'node:crypto';
import { HttpStatus, Inject, Injectable } from '@nestjs/common';
import type { DuplicateReason, PossibleDuplicates } from '@wbssms/shared/duplicates';
import { and, eq, isNull, sql } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import { ApiError } from '../../platform/api-error.ts';
import { Clock } from '../../platform/clock.ts';
import { Database } from '../../platform/database/database.ts';
import { AuditTrail } from '../audit/index.ts';
import { KnownPeople, type Match, reasonsBetween, type Someone } from './known-people.ts';
import { People } from './people.ts';
import { birthDateOf } from './person-details.ts';
import { familyTie, notDuplicate, person } from './tables.ts';

/**
 * Which of these people the user may be shown: all that a question holds, or only the name and phones
 * of a relative from elsewhere.
 */
export type Reach = (ids: string[]) => Promise<ReadonlyMap<string, 'all' | 'as_relative'>>;

/** Someone who has just been recorded, and what was decided about the people they resemble. */
interface Newcomer {
  id: string;
  someone: Someone;
  /** People whom the officer saw and decided to be somebody else. */
  notDuplicateOf: string[];
  /** Where the newcomer is in the request, such as `relative`. Empty for the request itself. */
  path: string;
  reach: Reach;
  /** Their guardian, if they were recorded in the same request. */
  newGuardian?: { id: string; someone: Someone; isSomeoneElse: boolean } | undefined;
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
  /** Ends when the last of those who wait in `recording` has had their turn. */
  #lastTurn: Promise<unknown> = Promise.resolve();

  constructor(
    @Inject(Database) private readonly database: Database,
    @Inject(Clock) private readonly clock: Clock,
    @Inject(AuditTrail) private readonly audit: AuditTrail,
    @Inject(People) private readonly people: People,
  ) {}

  /**
   * Runs work that records people, in a transaction. Only one can do so at a time, because each has
   * to be compared with those before. The others wait here without a database connection, so that
   * there are enough left for everything else, such as scans.
   */
  recording<T>(work: () => Promise<T>): Promise<T> {
    if (this.database.inTransaction) return this.database.transaction(work);
    const turn = this.#lastTurn.then(() => this.database.transaction(work));
    this.#lastTurn = turn.catch(() => {});
    return turn;
  }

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
    const open: string[] = [];
    for (const newcomer of newcomers) {
      const { shown, hidden } = await this.#compare(known, newcomer.someone, newcomer.reach);
      const isOpen = shown.some(({ id }) => !newcomer.notDuplicateOf.includes(id));
      const { newGuardian: guardian } = newcomer;
      const isLikeGuardian =
        !!guardian && reasonsBetween(newcomer.someone, guardian.someone).length > 0;
      if (isLikeGuardian && !guardian.isSomeoneElse) open.push('family.guardian.isSomeoneElse');
      if (isOpen) open.push(newcomer.path ? `${newcomer.path}.notDuplicateOf` : 'notDuplicateOf');
      found.push({ newcomer, shown, hidden, likeGuardian: isLikeGuardian && guardian });
    }
    if (open.length > 0) {
      throw new ApiError(
        HttpStatus.CONFLICT,
        'duplicates.undecided',
        'Someone on record may be the same person',
        open.map((path) => ({ path, message: 'must say whether everyone alike is somebody else' })),
      );
    }
    for (const { newcomer, shown, hidden, likeGuardian } of found) {
      if (likeGuardian) await this.#rememberNotDuplicate(newcomer.id, likeGuardian.id);
      for (const { id } of shown) await this.#rememberNotDuplicate(newcomer.id, id);
      await this.#leaveOpen(newcomer.id, hidden);
      known.add(newcomer.id, newcomer.someone);
    }
  }

  /** The people whom someone new resembles. It says nothing about any whom the user may not see. */
  async find(someone: Someone, reach: Reach): Promise<PossibleDuplicates['items']> {
    const { shown, reached } = await this.#compare(await this.known(), someone, reach);
    return this.#detailsOf(shown, reached);
  }

  /** Whom someone resembles by what the user may know, and who else is alike. */
  async #compare(known: KnownPeople, someone: Someone, reach: Reach) {
    const reached = await reach(known.namesakesOf(someone));
    const asRelatives = new Set(
      [...reached].filter(([, extent]) => extent === 'as_relative').map(([id]) => id),
    );
    const shown = known.matchesOf(someone, asRelatives).filter(({ id }) => reached.has(id));
    const isShown = new Set(shown.map(({ id }) => id));
    const hidden = known.matchesOf(someone).filter(({ id }) => !isShown.has(id));
    return { reached, shown, hidden };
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

  async #detailsOf(
    matches: Match[],
    reached: Awaited<ReturnType<Reach>>,
  ): Promise<PossibleDuplicates['items']> {
    const items: PossibleDuplicates['items'] = [];
    const summaries = await this.people.byIds(matches.map(({ id }) => id));
    for (const { id, reasons } of matches) {
      const [row] = await this.database.connection
        .select({ gender: person.gender, phones: person.phones, guardian })
        .from(person)
        .leftJoin(familyTie, isPrimaryTie)
        .leftJoin(guardian, eq(guardian.id, familyTie.relativeId))
        .where(eq(person.id, id));
      const summary = summaries.get(id)!;
      const { givenName, fatherName, grandfatherName } = summary;
      items.push(
        reached.get(id) === 'all'
          ? { ...summary, ...row!, reasons }
          : { id, givenName, fatherName, grandfatherName, phones: row!.phones, reasons },
      );
    }
    return items;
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

  /**
   * They stay undecided pairs, for whoever may see both. All are logged at once, so that the time it
   * takes does not tell how many there are.
   */
  async #leaveOpen(newId: string, hidden: Match[]): Promise<void> {
    await this.audit.recordChanges(
      hidden
        .flatMap(({ id }) => [newId, id])
        .map((concerned) => ({
          action: 'duplicates.left_open',
          recordType: 'people.person',
          recordId: newId,
          personId: concerned,
        })),
    );
  }
}
