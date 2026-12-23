import { HttpStatus, Inject, Injectable } from '@nestjs/common';
import type { IsoDate } from '@wbssms/shared/calendar';
import type {
  AgeBand,
  AgeBandSet,
  NewAgeBandSet,
  Section,
  SectionChange,
} from '@wbssms/shared/settings';
import { asc, eq, inArray, lt, lte, max, sql } from 'drizzle-orm';
import { ApiError } from '../../platform/api-error.ts';
import { Clock } from '../../platform/clock.ts';
import { Database } from '../../platform/database/database.ts';
import { violates } from '../../platform/database/violation.ts';
import { AuditTrail, changesBetween, RecordNames } from '../audit/index.ts';
import { ageBand, section } from './tables.ts';

/** The first day of the set that the school began with: before every other day. */
const ALWAYS = '-infinity';

@Injectable()
export class Sections {
  constructor(
    @Inject(Database) private readonly database: Database,
    @Inject(Clock) private readonly clock: Clock,
    @Inject(AuditTrail) private readonly audit: AuditTrail,
    @Inject(RecordNames) names: RecordNames,
  ) {
    names.register('settings.section', { namesOf: (ids) => this.#namesOf(ids) });
  }

  /**
   * Every Section with the ages that fit it on this day, ordered by age. `sectionForAge` of
   * `@wbssms/shared/settings` chooses the one for an age.
   */
  async on(day: IsoDate): Promise<Section[]> {
    const { connection } = this.database;
    const inForce = connection
      .select({ startsOn: max(ageBand.startsOn) })
      .from(ageBand)
      .where(lte(ageBand.startsOn, day));
    return connection
      .select({
        id: section.id,
        code: section.code,
        name: section.name,
        letter: section.letter,
        minAge: ageBand.minAge,
        maxAge: ageBand.maxAge,
      })
      .from(section)
      .innerJoin(ageBand, eq(ageBand.sectionId, section.id))
      .where(eq(ageBand.startsOn, inForce))
      .orderBy(asc(ageBand.minAge));
  }

  /** The Section with this identifier. Refuses the request if there is none. */
  async require(id: string): Promise<Section> {
    const found = (await this.on(this.clock.today())).find((candidate) => candidate.id === id);
    if (!found) {
      throw new ApiError(
        HttpStatus.BAD_REQUEST,
        'settings.section_not_found',
        'There is no such Section',
      );
    }
    return found;
  }

  async change(id: string, changes: SectionChange): Promise<Section> {
    return this.database.transaction(async () => {
      const [before] = await this.database.connection
        .select({ name: section.name, letter: section.letter })
        .from(section)
        .where(eq(section.id, id))
        .for('update');
      if (!before) {
        throw new ApiError(
          HttpStatus.NOT_FOUND,
          'settings.section_not_found',
          'There is no such Section',
        );
      }
      const after = { ...before, ...changes };
      const changed = changesBetween(before, after, { sensitive: [] });
      if (Object.keys(changed).length > 0) {
        await this.#save(id, after);
        await this.audit.recordChange({
          action: 'settings.section_changed',
          recordType: 'settings.section',
          recordId: id,
          changes: changed,
        });
      }
      return this.require(id);
    });
  }

  async #save(id: string, values: { name: string; letter: string }): Promise<void> {
    try {
      await this.database.connection.update(section).set(values).where(eq(section.id, id));
    } catch (error) {
      if (violates(error, 'section_letter_unique')) {
        throw new ApiError(
          HttpStatus.CONFLICT,
          'settings.letter_taken',
          'Another Section has this letter',
        );
      }
      if (violates(error, 'section_name_unique')) {
        throw new ApiError(HttpStatus.CONFLICT, 'settings.name_taken', 'The name is taken');
      }
      throw error;
    }
  }

  async ageBandSets(): Promise<AgeBandSet[]> {
    const rows = await this.database.connection
      .select()
      .from(ageBand)
      .orderBy(asc(ageBand.startsOn), asc(ageBand.minAge));
    const sets = new Map<string, AgeBand[]>();
    for (const { startsOn, ...band } of rows) {
      sets.set(startsOn, [...(sets.get(startsOn) ?? []), band]);
    }
    return [...sets].map(([startsOn, bands]) => ({
      startsOn: startsOn === ALWAYS ? null : startsOn,
      bands,
    }));
  }

  /** Gives every Section new ages from a day on. The sets before and after it stay as they are. */
  async planAgeBands({ startsOn, bands: unordered }: NewAgeBandSet): Promise<AgeBandSet> {
    if (startsOn < this.clock.today()) {
      throw new ApiError(
        HttpStatus.BAD_REQUEST,
        'settings.age_bands_in_past',
        'Age bands cannot change on a day that has passed',
      );
    }
    const bands = unordered.toSorted((a, b) => a.minAge - b.minAge);
    return this.database.transaction(async () => {
      await this.#lockAgeBands();
      const before = await this.#bandsBefore(startsOn);
      requireOneSectionForEachAge(bands, before);
      if ((await this.#bandsFrom(startsOn)).length > 0) {
        throw new ApiError(
          HttpStatus.CONFLICT,
          'settings.age_bands_day_taken',
          'Other age bands already start on this day',
        );
      }
      await this.database.connection
        .insert(ageBand)
        .values(bands.map((band) => ({ ...band, startsOn })));
      for (const { sectionId, changes } of changedBands(before, bands)) {
        await this.audit.recordChange({
          action: 'settings.age_band_planned',
          recordType: 'settings.section',
          recordId: sectionId,
          changes,
          details: { startsOn },
        });
      }
      return { startsOn, bands };
    });
  }

  /** Removes a set of age bands before the day on which it would have been used for the first time. */
  async withdrawAgeBands(startsOn: IsoDate): Promise<void> {
    await this.database.transaction(async () => {
      await this.#lockAgeBands();
      const withdrawn = await this.#bandsFrom(startsOn);
      if (withdrawn.length === 0) {
        throw new ApiError(
          HttpStatus.NOT_FOUND,
          'settings.age_bands_not_found',
          'No age bands start on this day',
        );
      }
      if (startsOn < this.clock.today()) {
        throw new ApiError(
          HttpStatus.CONFLICT,
          'settings.age_bands_in_use',
          'These age bands have already been used',
        );
      }
      const before = await this.#bandsBefore(startsOn);
      await this.database.connection.delete(ageBand).where(eq(ageBand.startsOn, startsOn));
      for (const { sectionId, changes } of changedBands(withdrawn, before)) {
        await this.audit.recordChange({
          action: 'settings.age_band_withdrawn',
          recordType: 'settings.section',
          recordId: sectionId,
          changes,
          details: { startsOn },
        });
      }
    });
  }

  async #namesOf(ids: string[]): Promise<Map<string, string>> {
    const found = await this.database.connection
      .select({ id: section.id, name: section.name })
      .from(section)
      .where(inArray(section.id, ids));
    return new Map(found.map(({ id, name }) => [id, name]));
  }

  /** Changes to age bands wait for each other, so that each is logged against what it replaces. */
  async #lockAgeBands(): Promise<void> {
    await this.database.connection.execute(
      sql`SELECT pg_advisory_xact_lock(hashtext('settings.age_bands'))`,
    );
  }

  #bandsFrom(startsOn: IsoDate): Promise<AgeBand[]> {
    return this.database.connection
      .select(bandColumns)
      .from(ageBand)
      .where(eq(ageBand.startsOn, startsOn))
      .orderBy(asc(ageBand.minAge));
  }

  /** The bands that apply until the day before. */
  async #bandsBefore(startsOn: IsoDate): Promise<AgeBand[]> {
    const { connection } = this.database;
    const previous = connection
      .select({ startsOn: max(ageBand.startsOn) })
      .from(ageBand)
      .where(lt(ageBand.startsOn, startsOn));
    return connection
      .select(bandColumns)
      .from(ageBand)
      .where(eq(ageBand.startsOn, previous))
      .orderBy(asc(ageBand.minAge));
  }
}

const bandColumns = {
  sectionId: ageBand.sectionId,
  minAge: ageBand.minAge,
  maxAge: ageBand.maxAge,
} satisfies Record<keyof AgeBand, unknown>;

function changedBands(before: AgeBand[], after: AgeBand[]) {
  return after
    .map(({ sectionId, ...ages }) => {
      const { minAge, maxAge } = before.find((band) => band.sectionId === sectionId)!;
      return { sectionId, changes: changesBetween({ minAge, maxAge }, ages, { sensitive: [] }) };
    })
    .filter(({ changes }) => Object.keys(changes).length > 0);
}

/** Refuses bands, ordered by age, that would leave someone with no Section or with two. */
function requireOneSectionForEachAge(bands: AgeBand[], before: AgeBand[]): void {
  const named = new Set(bands.map(({ sectionId }) => sectionId));
  const isComplete =
    bands.length === before.length && before.every(({ sectionId }) => named.has(sectionId));
  if (!isComplete) {
    throw new ApiError(
      HttpStatus.BAD_REQUEST,
      'settings.age_bands_incomplete',
      'Every Section must have ages once',
    );
  }
  if (bands.some(({ minAge, maxAge }) => maxAge !== null && maxAge < minAge)) {
    throw new ApiError(
      HttpStatus.BAD_REQUEST,
      'settings.age_bands_reversed',
      'A band ends before it begins',
    );
  }
  // What each band leaves for the next one to begin with.
  const following = bands.map(({ maxAge }) => (maxAge === null ? Infinity : maxAge + 1));
  if (bands.some(({ minAge }, index) => index > 0 && minAge < following[index - 1]!)) {
    throw new ApiError(
      HttpStatus.BAD_REQUEST,
      'settings.age_bands_overlap',
      'Two Sections have the same age',
    );
  }
  const hasGap = bands.some(({ minAge }, index) => index > 0 && minAge > following[index - 1]!);
  if (hasGap || following.at(-1) !== Infinity) {
    throw new ApiError(
      HttpStatus.BAD_REQUEST,
      'settings.age_bands_gap',
      'An age above the youngest has no Section',
    );
  }
  if (changedBands(before, bands).length === 0) {
    throw new ApiError(
      HttpStatus.BAD_REQUEST,
      'settings.age_bands_unchanged',
      'These ages already apply',
    );
  }
}
