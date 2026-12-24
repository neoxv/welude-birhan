import { HttpStatus, Inject, Injectable } from '@nestjs/common';
import type { IsoDate } from '@wbssms/shared/calendar';
import {
  type DetailField,
  type DetailsChange,
  type DetailsToEdit,
  type EditableDetails,
} from '@wbssms/shared/editing';
import { joinedDetails, type Merge } from '@wbssms/shared/merging';
import { Names } from '@wbssms/shared/people';
import { desc, eq, sql } from 'drizzle-orm';
import { ApiError } from '../../platform/api-error.ts';
import { Clock } from '../../platform/clock.ts';
import { CurrentActor } from '../../platform/current-actor.ts';
import { Database } from '../../platform/database/database.ts';
import { AuditTrail, changesBetween } from '../audit/index.ts';
import { Lists } from '../settings/index.ts';
import { Family } from './family.ts';
import { possibleBirth } from './newcomer-rules.ts';
import { type DetailColumns, detailsOf, requireOfferedItems } from './person-details.ts';
import {
  type FieldChange,
  fieldChanges,
  madeNow,
  type MergeMade,
  notKept,
  requireReason,
  requireSameVersion,
} from './record-change.ts';
import { People } from './people.ts';
import { Standings } from './standings.ts';
import { detailChange, person } from './tables.ts';

type Row = typeof person.$inferSelect;

/** Corrects the details of people, and keeps what they were before. */
@Injectable()
export class Editing {
  constructor(
    @Inject(Database) private readonly database: Database,
    @Inject(Clock) private readonly clock: Clock,
    @Inject(CurrentActor) private readonly actor: CurrentActor,
    @Inject(AuditTrail) private readonly audit: AuditTrail,
    @Inject(Lists) private readonly lists: Lists,
    @Inject(Family) private readonly family: Family,
    @Inject(People) private readonly people: People,
    @Inject(Standings) private readonly standings: Standings,
  ) {}

  /** The details as they are now, for a form that changes them. */
  async open(personId: string): Promise<DetailsToEdit> {
    const row = await this.#row(personId);
    return { version: row.version, details: editable(row) };
  }

  /** Saves everything or nothing. The changes, their history and the audit entry belong together. */
  async save(
    personId: string,
    { version, reason, changes, ageConfirmed }: DetailsChange,
  ): Promise<void> {
    await this.database.transaction(async () => {
      await this.family.lockWithRelatives(personId);
      const row = await this.#row(personId);
      requireSameVersion(version, row.version);
      const before = editable(row);
      const after = asStored({ ...before, ...changes }, before, this.clock.today());
      const changed = fieldChanges(before, after);
      if (changed.length === 0) return;

      requireReason(changed, reason);
      if (row.learnerFrom) requireLearnerDetails(after);
      await requireOfferedItems(this.lists, after, before);
      const columns = columnsOf(after);
      await this.#store(row, columns, reason, changed);
      if (changed.some(({ field }) => field === 'birthDate' || field === 'phones')) {
        await this.family.requireFitting(personId);
      }
      // Last, so that nobody confirms something that is then refused.
      const { birthDate } = after;
      const isNewBirth = changed.some(({ field }) => field === 'birthDate');
      if (isNewBirth && birthDate && !ageConfirmed) {
        if (!(await this.standings.fitsCategory(personId, birthDate))) throw unlikeCategory();
      }
      await this.audit.recordChange({
        action: 'people.details_changed',
        recordType: 'people.person',
        recordId: personId,
        personId,
        changes: changesBetween(columnsOf(before), columns, { sensitive: 'all' }),
      });
      if (isNewBirth) await this.standings.birthCorrected(personId);
    });
  }

  /**
   * Adds what was missing about someone on record, as their registration does, so that it is in the
   * history too, and noticed by whoever is changing them. Call it in a transaction that has locked
   * the person. The checks and the audit entry are up to the caller.
   */
  async complete(row: Row, columns: DetailColumns): Promise<void> {
    const changed = fieldChanges(editable(row), editable({ ...row, ...columns }));
    if (changed.length > 0) await this.#store(row, columns, null, changed);
  }

  /**
   * Joins the details of two records of one person, as an officer chose, and gives the history of the
   * one to the other. What the other record said and is not kept is in the history too. Call it in the
   * transaction of the merge.
   */
  async join(
    keptId: string,
    mergedId: string,
    choices: Merge['choices'],
    { id: mergeId, reason }: MergeMade,
  ): Promise<void> {
    const kept = await this.#row(keptId);
    const before = editable(kept);
    const other = editable(await this.#row(mergedId));
    const after = asStored(
      joinedDetails({ id: keptId, details: before }, { id: mergedId, details: other }, choices),
      before,
      this.clock.today(),
    );
    await this.database.connection
      .update(detailChange)
      .set({ personId: keptId, mergeId: sql`coalesce(${detailChange.mergeId}, ${mergeId})` })
      .where(eq(detailChange.personId, mergedId));
    const changed = fieldChanges(before, after);
    // Also if nothing changed, so that a form which is open now is not saved over the merge.
    await this.#store(kept, columnsOf(after), reason, changed);
    const lost = notKept(other, after);
    if (lost.length > 0) {
      await this.database.connection.insert(detailChange).values({
        ...madeNow(keptId, this.clock, this.actor, mergeId),
        ...{ reason, changes: lost },
      });
    }
    if (changed.length === 0) return;
    await this.audit.recordChange({
      action: 'people.details_changed',
      recordType: 'people.person',
      recordId: keptId,
      personId: keptId,
      changes: changesBetween(columnsOf(before), columnsOf(after), { sensitive: 'all' }),
    });
  }

  /** Every save, the latest first. The names are apart, because more people may see them. */
  async history(personId: string) {
    const rows = await this.database.connection
      .select()
      .from(detailChange)
      .where(eq(detailChange.personId, personId))
      .orderBy(desc(detailChange.sequence));
    return rows.map(({ id, changedAt, username, mergeId, reason, changes }) => ({
      id,
      isOfOther: mergeId !== null,
      changedAt: changedAt.toISOString(),
      username,
      reason,
      names: changes.filter(isOfName),
      personal: changes.filter((change) => !isOfName(change)),
    }));
  }

  async #store(
    { id, version }: Row,
    columns: DetailColumns,
    reason: string | null,
    changes: FieldChange<DetailField>[],
  ): Promise<void> {
    await this.database.connection
      .update(person)
      .set({ ...columns, version: version + 1 })
      .where(eq(person.id, id));
    if (changes.length === 0) return;
    await this.database.connection
      .insert(detailChange)
      .values({ ...madeNow(id, this.clock, this.actor), reason, changes });
  }

  async #row(personId: string) {
    const [row] = await this.database.connection
      .select()
      .from(person)
      .where(eq(person.id, personId));
    if (!row) throw await this.people.whyGone(personId);
    return row;
  }
}

const isOfName = (change: FieldChange<DetailField>): change is FieldChange<keyof Names> =>
  Object.hasOwn(Names.shape, change.field);

/** The details of a row side by side, as they are edited. */
function editable(row: Row): EditableDetails {
  const { givenName, fatherName, grandfatherName } = row;
  const { personal, contact, work } = detailsOf(row);
  const { address, ...reach } = contact;
  return { givenName, fatherName, grandfatherName, ...personal, ...reach, ...address, ...work };
}

function columnsOf({ birthDate, emergencyContact, ...same }: EditableDetails): DetailColumns {
  return {
    ...same,
    birthDate: birthDate?.date ?? null,
    birthDatePrecision: birthDate?.precision ?? null,
    emergencyName: emergencyContact?.name ?? null,
    emergencyPhone: emergencyContact?.phone ?? null,
  };
}

/** Puts what was sent into the one form in which it is stored. */
function asStored(sent: EditableDetails, before: EditableDetails, today: IsoDate): EditableDetails {
  const { birthDate, phones, skillIds } = sent;
  return {
    ...sent,
    birthDate: birthDate && possibleBirth(birthDate, today, 'changes.birthDate'),
    phones: [...new Set(phones)],
    // Their order means nothing, so another order is no change.
    skillIds: [...new Set([...before.skillIds.filter((id) => skillIds.includes(id)), ...skillIds])],
  };
}

/** What registration asks of everyone cannot be cleared later. Phones are up to the family. */
function requireLearnerDetails(details: EditableDetails): void {
  const cleared = (['gender', 'birthDate'] as const).filter((field) => details[field] === null);
  if (cleared.length === 0) return;
  throw new ApiError(
    HttpStatus.BAD_REQUEST,
    'editing.still_needed',
    'Everyone who is registered has a gender and a birth date',
    cleared.map((field) => ({ path: `changes.${field}`, message: 'must be there' })),
  );
}

/** Not a mistake for certain: the paper with the birth date is right, whatever the Category is. */
export const unlikeCategory = () =>
  new ApiError(
    HttpStatus.CONFLICT,
    'editing.age_unlike_category',
    'The new age does not fit the Category of this Member. Send ageConfirmed if it is right',
  );
