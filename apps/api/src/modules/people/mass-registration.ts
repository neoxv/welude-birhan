import { randomUUID } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import { type IsoDate, isMinor, type RecordedDate } from '@wbssms/shared/calendar';
import { MAX_PHONES, type NewPerson, type Relative } from '@wbssms/shared/people';
import { and, asc, inArray, isNull, or } from 'drizzle-orm';
import { forChunks, inChunks } from '../../platform/database/chunks.ts';
import { Clock } from '../../platform/clock.ts';
import { Database } from '../../platform/database/database.ts';
import { AuditTrail, type Changes, changesBetween } from '../audit/index.ts';
import { Lists } from '../settings/index.ts';
import { knownColumns } from './completeness.ts';
import { Editing } from './editing.ts';
import { Family } from './family.ts';
import { type CheckedNewcomer, NewcomerChecks, objectionTo } from './newcomer-checks.ts';
import { lackingEssentials, requireAlive, requireGivenInLife } from './newcomer-rules.ts';
import { Newcomers } from './newcomers.ts';
import { People, type PersonOnDay } from './people.ts';
import { changesOf, columnsOf, columnsOfRelative, completed } from './person-details.ts';
import { Standings } from './standings.ts';
import { consent, familyTie, notDuplicate, person, sectionPeriod } from './tables.ts';

export type NewRelative = Extract<Relative, { kind: 'new' }>;

/**
 * What someone on record is to another: their primary guardian, their parent or guardian, someone
 * whose parent or guardian they are, or related in some other way, such as their sister.
 */
export type Relation = 'primary_guardian' | 'guardian' | 'dependant' | 'other';

/** Someone on record who has a part in a mass registration. Nobody else can change them meanwhile. */
export interface PersonOnRecord {
  person: PersonOnDay;
  phones: string[];
  /** A Learner or a Member. Anyone else is on record only for another person, such as a guardian. */
  isRegistered: boolean;
  /** Whether they are the parent or guardian of someone. */
  isResponsible: boolean;
  /** The day on which they died, if that is recorded. */
  diedOn: IsoDate | undefined;
  /** Everyone to whom they are related, and what these are to them. */
  relatives: ReadonlyMap<string, Relation>;
  /** Given for them. */
  consents: readonly Pick<typeof consent.$inferSelect, 'givenBy' | 'method' | 'givenOn'>[];
  /** Everyone who resembles them and was found to be somebody else. */
  others: ReadonlySet<string>;
  row: typeof person.$inferSelect;
}

/** The guardian whom someone will have, new or on record. */
export interface GuardianToBe {
  /** New or on record. */
  id: string;
  phones: readonly string[];
  birthDate: RecordedDate | null;
  diedOn: IsoDate | undefined;
}

export interface NewcomerToRecord {
  /** A new id, or that of someone who is on record only for another person. */
  id: string;
  newcomer: NewPerson;
  onRecord?: PersonOnRecord | undefined;
  /** What the check found. */
  checked: CheckedNewcomer;
  /** One of the `relatives` that are recorded with them, another newcomer or someone on record. */
  guardianId: string | null;
}

/**
 * Registers thousands of people in one transaction, in seconds. It has the same rules as
 * `Registration`, but asks each of them for all people at once. The questions about duplicates are up
 * to the caller, who begins with `Duplicates.recording` and `Duplicates.known`. So is the audit log:
 * `record` says what belongs in the entry of each person.
 */
@Injectable()
export class MassRegistration {
  constructor(
    @Inject(Database) private readonly database: Database,
    @Inject(Clock) private readonly clock: Clock,
    @Inject(AuditTrail) private readonly audit: AuditTrail,
    @Inject(Lists) private readonly lists: Lists,
    @Inject(People) private readonly people: People,
    @Inject(Editing) private readonly editing: Editing,
    @Inject(Newcomers) private readonly newcomers: Newcomers,
    @Inject(NewcomerChecks) private readonly checks: NewcomerChecks,
    @Inject(Family) private readonly family: Family,
    @Inject(Standings) private readonly standings: Standings,
  ) {}

  /**
   * People on record who will be guardians, or who turn out to be one of the newcomers. Others who
   * want to change them wait until the transaction ends. Leaves out ids that belong to nobody.
   */
  async lock(ids: readonly string[]): Promise<Map<string, PersonOnRecord>> {
    const { connection } = this.database;
    const rows = await inChunks(ids, (some) =>
      connection
        .select()
        .from(person)
        .where(inArray(person.id, some))
        // In the same order as in `Family`, so that two changes never wait for each other.
        .orderBy(asc(person.id))
        .for('no key update'),
    );
    const found = rows.map(({ id }) => id);
    const people = await this.people.byIds(found);
    const responsible = await this.#responsible();
    const deaths = await this.standings.deathsOf(found);
    const relatives = new Map(found.map((id) => [id, new Map<string, Relation>()]));
    const others = new Map(found.map((id) => [id, new Set<string>()]));
    const guardians = new Set<string>();
    const ties = await inChunks(found, (some) =>
      connection
        .select()
        .from(familyTie)
        .where(
          and(
            or(inArray(familyTie.personId, some), inArray(familyTie.relativeId, some)),
            isNull(familyTie.endedAt),
          ),
        ),
    );
    for (const { personId, relativeId, isPrimaryGuardian, relationshipId } of ties) {
      const isResponsible = isPrimaryGuardian || responsible.includes(relationshipId);
      relatives
        .get(personId)
        ?.set(
          relativeId,
          isPrimaryGuardian ? 'primary_guardian' : isResponsible ? 'guardian' : 'other',
        );
      relatives.get(relativeId)?.set(personId, isResponsible ? 'dependant' : 'other');
      if (isResponsible) guardians.add(relativeId);
    }
    const pairs = await inChunks(found, (some) =>
      connection
        .select()
        .from(notDuplicate)
        .where(or(inArray(notDuplicate.personId, some), inArray(notDuplicate.otherId, some))),
    );
    for (const { personId, otherId } of pairs) {
      others.get(personId)?.add(otherId);
      others.get(otherId)?.add(personId);
    }
    const consents = Map.groupBy(
      await inChunks(found, (some) =>
        connection.select().from(consent).where(inArray(consent.personId, some)),
      ),
      ({ personId }) => personId,
    );
    return new Map(
      rows.map((row) => [
        row.id,
        {
          row,
          person: people.get(row.id)!,
          phones: row.phones,
          isRegistered: row.learnerFrom !== null,
          isResponsible: guardians.has(row.id),
          diedOn: deaths.get(row.id),
          relatives: relatives.get(row.id)!,
          consents: consents.get(row.id) ?? [],
          others: others.get(row.id)!,
        },
      ]),
    );
  }

  /** Reads what the rules need to know, once for all newcomers, and gives the check of each. */
  async prepare(): Promise<
    (
      newcomer: NewPerson,
      guardian: GuardianToBe | null,
      onRecord: PersonOnRecord | undefined,
    ) => CheckedNewcomer
  > {
    const today = this.clock.today();
    const check = await this.checks.prepare();
    return (newcomer, guardian, onRecord) => {
      const { personal, contact, family } = newcomer;
      // What is on record stays, so it is what counts.
      const details = onRecord ? completed(onRecord.row, columnsOf(newcomer)) : undefined;
      const relative = family.guardian?.relative;
      const checked = check({
        ...newcomer,
        personal: { ...personal, birthDate: onRecord?.person.birthDate ?? personal.birthDate },
        contact: { ...contact, phones: details?.phones ?? contact.phones },
        family: {
          ...family,
          guardian: family.guardian && {
            ...family.guardian,
            relative:
              guardian && relative?.kind === 'new'
                ? { ...relative, phones: [...guardian.phones] }
                : family.guardian.relative,
          },
        },
      });
      const { objections } = checked;
      if (details && details.phones.length > MAX_PHONES) {
        objections.push({ path: 'contact.phones.0', code: 'people.too_many_phones' });
      }
      if (guardian && isMinor(guardian.birthDate, today)) {
        objections.push({ path: 'family.guardian', code: 'family.guardian_too_young' });
      }
      if (guardian) {
        // Whoever was the guardian before stays it, as by hand.
        const isGuardian = onRecord?.relatives.get(guardian.id) === 'primary_guardian';
        const dead =
          (!isGuardian && objectionTo(() => requireAlive(guardian.diedOn))) ||
          (family.consent &&
            objectionTo(() => requireGivenInLife(guardian.diedOn, family.consent!.givenOn)));
        if (dead) objections.push(dead);
      }
      if (onRecord?.isResponsible && isMinor(checked.birthDate, today)) {
        objections.push({ path: 'personal.birthDate', code: 'family.guardian_too_young' });
      }
      return checked;
    };
  }

  /**
   * Saves people to whom `prepare` did not object, with their new guardians. `others` are pairs who
   * resemble each other and are not the same. Gives what to log about each new person.
   */
  async record({
    newcomers,
    relatives,
    others,
  }: {
    newcomers: readonly NewcomerToRecord[];
    relatives: readonly { id: string; relative: NewRelative }[];
    others: readonly (readonly [string, string])[];
  }): Promise<Map<string, Changes>> {
    const today = this.clock.today();
    const registeredAt = this.clock.now();
    const changes = new Map<string, Changes>();
    const { connection } = this.database;

    const rows = relatives.map(({ id, relative }) => {
      const details = columnsOfRelative(relative);
      changes.set(id, changesOf(details));
      return { ...details, id, learnerFrom: null as string | null, registeredAt };
    });
    const known = [];
    for (const { id, newcomer, onRecord, checked } of newcomers) {
      const { personal } = newcomer;
      const typed = columnsOf({
        ...newcomer,
        personal: { ...personal, birthDate: checked.birthDate },
      });
      const details = onRecord ? completed(onRecord.row, typed) : typed;
      changes.set(id, {
        ...changesOf(details, onRecord?.row),
        ...changesBetween(
          null,
          {
            sectionId: checked.sectionId,
            guardian: newcomer.family.guardian ? true : null,
            consent: newcomer.family.consent ? true : null,
          },
          { sensitive: 'all' },
        ),
      });
      if (onRecord) known.push({ onRecord, details });
      else rows.push({ ...details, id, learnerFrom: today, registeredAt });
    }
    await forChunks(rows, (some) => connection.insert(person).values(some));
    for (const { onRecord, details } of known) {
      await this.editing.complete(onRecord.row, details);
    }
    await forChunks(
      known.map(({ onRecord }) => onRecord.row.id),
      (some) =>
        connection.update(person).set({ learnerFrom: today }).where(inArray(person.id, some)),
    );
    await forChunks(
      newcomers.flatMap(({ id, checked: { sectionId } }) =>
        sectionId ? [{ id: randomUUID(), personId: id, sectionId, startsOn: today }] : [],
      ),
      (some) => connection.insert(sectionPeriod).values(some),
    );
    await this.#recordFamilies(newcomers);
    await this.#recordOthers(others);
    await this.#requireEssentials(newcomers.map(({ id }) => id));
    await this.newcomers.registered(
      newcomers.map(({ id }) => id),
      { isLogged: false },
    );
    return changes;
  }

  async #recordFamilies(newcomers: readonly NewcomerToRecord[]): Promise<void> {
    const { connection } = this.database;
    const [guardian] = await this.#responsible();
    const now = this.clock.now();
    const withGuardian = newcomers.flatMap(({ id, newcomer, onRecord, guardianId }) =>
      guardianId ? [{ id, guardianId, family: newcomer.family, isOnRecord: !!onRecord }] : [],
    );
    // Only someone on record can have a guardian already.
    for (const { id, guardianId, family } of withGuardian.filter(({ isOnRecord }) => isOnRecord)) {
      await this.family.giveGuardian(id, guardianId, family.guardian?.relationshipId);
    }
    await forChunks(
      withGuardian
        .filter(({ isOnRecord }) => !isOnRecord)
        .map(({ id, guardianId, family }) => ({
          ...{ id: randomUUID(), personId: id, relativeId: guardianId, isPrimaryGuardian: true },
          relationshipId: family.guardian?.relationshipId ?? guardian!,
          addedAt: now,
        })),
      (some) => connection.insert(familyTie).values(some),
    );
    await forChunks(
      withGuardian.flatMap(({ id, guardianId, family: { consent: given } }) =>
        given
          ? [{ ...given, id: randomUUID(), personId: id, givenBy: guardianId, recordedAt: now }]
          : [],
      ),
      (some) => connection.insert(consent).values(some),
    );
  }

  /** So that nobody is asked about them again. */
  async #recordOthers(others: readonly (readonly [string, string])[]): Promise<void> {
    const decidedAt = this.clock.now();
    const added = await inChunks(
      others.map((pair) => {
        const [personId, otherId] = pair.toSorted() as [string, string];
        return { id: randomUUID(), personId, otherId, decidedAt };
      }),
      (some) =>
        this.database.connection
          .insert(notDuplicate)
          .values(some)
          // An earlier decision about someone who was on record says the same.
          .onConflictDoNothing()
          .returning(),
    );
    await this.audit.recordChanges(
      added.flatMap(({ id, personId, otherId }) =>
        [personId, otherId].map((concerned) => ({
          action: 'duplicates.not_duplicate' as const,
          recordType: 'duplicates.decision' as const,
          recordId: id,
          personId: concerned,
        })),
      ),
    );
  }

  /** What was checked before holds of what is now stored, or there is a mistake in this program. */
  async #requireEssentials(ids: readonly string[]): Promise<void> {
    const today = this.clock.today();
    const stored = await inChunks(ids, (some) =>
      this.database.connection.select(knownColumns()).from(person).where(inArray(person.id, some)),
    );
    for (const known of stored) {
      const [lacking] = lackingEssentials(known, today);
      if (lacking) throw lacking;
    }
  }

  /** Guardian and parent, who look after the person. */
  async #responsible(): Promise<string[]> {
    const { relationships } = await this.lists.all();
    return ['guardian', 'parent'].map(
      (code) => relationships.find((item) => item.code === code)!.id,
    );
  }
}
