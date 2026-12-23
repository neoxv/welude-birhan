import { randomUUID } from 'node:crypto';
import { HttpStatus, Inject, Injectable } from '@nestjs/common';
import type { NewUnit, Unit, UnitChange } from '@wbssms/shared/settings';
import { asc, eq, inArray, sql } from 'drizzle-orm';
import { ApiError } from '../../platform/api-error.ts';
import { Clock } from '../../platform/clock.ts';
import { Database } from '../../platform/database/database.ts';
import { AuditTrail, changesBetween, RecordNames } from '../audit/index.ts';
import { unit } from './tables.ts';

type StoredUnit = typeof unit.$inferSelect;

/** The tree of the school's units, from the General Assembly down. */
@Injectable()
export class Organization {
  constructor(
    @Inject(Database) private readonly database: Database,
    @Inject(Clock) private readonly clock: Clock,
    @Inject(AuditTrail) private readonly audit: AuditTrail,
    @Inject(RecordNames) names: RecordNames,
  ) {
    names.register('settings.unit', { namesOf: (ids) => this.#namesOf(ids) });
  }

  /** Every unit by name, including those that have ended or not begun. */
  async units(): Promise<Unit[]> {
    const units = await this.database.connection.select().from(unit).orderBy(asc(unit.name));
    const byId = new Map(units.map((found) => [found.id, found]));
    const today = this.clock.today();
    return units.map((found) => ({
      ...found,
      active: withThoseAbove(found, byId).every(
        ({ startsOn, endsOn }) =>
          (startsOn === null || startsOn <= today) && (endsOn === null || today <= endsOn),
      ),
    }));
  }

  async add(added: NewUnit): Promise<Unit> {
    const id = randomUUID();
    return this.database.transaction(async () => {
      await this.#lockTree();
      await this.#check({ id, code: null, ...added });
      await this.database.connection.insert(unit).values({ id, ...added });
      await this.audit.recordChange({
        action: 'settings.unit_added',
        recordType: 'settings.unit',
        recordId: id,
        changes: changesBetween(null, added, { sensitive: [] }),
      });
      return this.#find(id);
    });
  }

  async change(id: string, changes: UnitChange): Promise<Unit> {
    return this.database.transaction(async () => {
      await this.#lockTree();
      const [before] = await this.database.connection.select().from(unit).where(eq(unit.id, id));
      if (!before) {
        throw new ApiError(
          HttpStatus.NOT_FOUND,
          'settings.unit_not_found',
          'There is no such unit',
        );
      }
      const after = { ...before, ...changes };
      const changed = changesBetween(before, after, { sensitive: [] });
      if (Object.keys(changed).length > 0) {
        await this.#check(after);
        await this.database.connection.update(unit).set(changes).where(eq(unit.id, id));
        await this.audit.recordChange({
          action: 'settings.unit_changed',
          recordType: 'settings.unit',
          recordId: id,
          changes: changed,
        });
      }
      return this.#find(id);
    });
  }

  async #namesOf(ids: string[]): Promise<Map<string, string>> {
    const found = await this.database.connection
      .select({ id: unit.id, name: unit.name })
      .from(unit)
      .where(inArray(unit.id, ids));
    return new Map(found.map(({ id, name }) => [id, name]));
  }

  async #find(id: string): Promise<Unit> {
    return (await this.units()).find((candidate) => candidate.id === id)!;
  }

  /** Two moves that are each right could together put units below each other, so they take turns. */
  async #lockTree(): Promise<void> {
    await this.database.connection.execute(
      sql`SELECT pg_advisory_xact_lock(hashtext('settings.organization'))`,
    );
  }

  async #check(saved: StoredUnit): Promise<void> {
    if (saved.startsOn && saved.endsOn && saved.endsOn < saved.startsOn) {
      throw new ApiError(
        HttpStatus.BAD_REQUEST,
        'settings.ends_before_start',
        'The last day is before the first',
      );
    }
    if (saved.parentId === null) return;
    const others = await this.database.connection.select().from(unit);
    const byId = new Map(others.map((found) => [found.id, found]));
    const parent = byId.get(saved.parentId);
    if (!parent) {
      throw new ApiError(
        HttpStatus.BAD_REQUEST,
        'settings.parent_not_found',
        'There is no such unit to belong to',
      );
    }
    if (withThoseAbove(parent, byId).some(({ id }) => id === saved.id)) {
      throw new ApiError(
        HttpStatus.BAD_REQUEST,
        'settings.unit_below_itself',
        'A unit cannot belong to itself or to a unit below it',
      );
    }
  }
}

function withThoseAbove(from: StoredUnit, byId: Map<string, StoredUnit>): StoredUnit[] {
  const path = [from];
  for (let next = from; next.parentId !== null; path.push(next)) next = byId.get(next.parentId)!;
  return path;
}
