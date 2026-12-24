import { randomUUID } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { HttpStatus, Inject, Injectable } from '@nestjs/common';
import type { Access } from '@wbssms/shared/access';
import {
  canKeepBoth,
  isContested,
  type Merge,
  MergeField,
  type MergePeriod,
} from '@wbssms/shared/merging';
import { ContactDetails } from '@wbssms/shared/people';
import { eq, inArray, or, sql } from 'drizzle-orm';
import { ApiError } from '../../platform/api-error.ts';
import { Clock } from '../../platform/clock.ts';
import { CurrentActor } from '../../platform/current-actor.ts';
import { Database } from '../../platform/database/database.ts';
import {
  agree,
  covering,
  firstDayOf,
  type HrHeadSaid,
  joined,
  type OnRecord,
} from '../../platform/database/joined-periods.ts';
import { withoutPlans } from '../../platform/database/periods.ts';
import { Duplicates } from './duplicates.ts';
import { Editing, unlikeCategory } from './editing.ts';
import { Family } from './family.ts';
import { MERGE_LOCK } from './people.ts';
import { type SectionPeriodOnRecord, SectionPeriods } from './section-periods.ts';
import { SpiritualDetails } from './spiritual-details.ts';
import { Standings } from './standings.ts';
import { departure, merge, person, personRecord } from './tables.ts';

type Answers = Pick<
  Merge,
  'keptId' | 'mergedId' | 'choices' | 'sectionOf' | 'primaryGuardianOf' | 'reason' | 'ageConfirmed'
>;

/**
 * What a merge does with everything that this module keeps about people. The merging module leads it,
 * decides who may see or do this, and tells the other modules to do their part.
 */
@Injectable()
export class PeopleMerge {
  constructor(
    @Inject(Database) private readonly database: Database,
    @Inject(Clock) private readonly clock: Clock,
    @Inject(CurrentActor) private readonly actor: CurrentActor,
    @Inject(Duplicates) private readonly duplicates: Duplicates,
    @Inject(Editing) private readonly editing: Editing,
    @Inject(SpiritualDetails) private readonly spiritual: SpiritualDetails,
    @Inject(Family) private readonly family: Family,
    @Inject(SectionPeriods) private readonly sections: SectionPeriods,
    @Inject(Standings) private readonly standings: Standings,
  ) {}

  /**
   * Runs work that joins two records, in one transaction. Until it ends, nobody else is recorded or
   * joined, nothing is recorded about anyone by those who call `People.holdOffMerges`, and neither
   * the two nor their relatives change. All locks are taken here, in one order, before anything is
   * read. A module that is asked to do its part must not lock what others hold while they wait for
   * one of these, such as a Session or an account.
   */
  whileJoining<T>(one: string, other: string, work: () => Promise<T>): Promise<T> {
    return this.duplicates.recording(async () => {
      await this.duplicates.lockRegister();
      await this.database.connection.execute(sql`SELECT pg_advisory_xact_lock(${MERGE_LOCK})`);
      await this.family.lockToJoin(one, other);
      return work();
    });
  }

  /** What was recorded about the Sections of each, and the ids of the changes that have begun. */
  recorded(personIds: readonly string[]): Promise<Map<string, OnRecord>> {
    return this.sections.recorded(personIds);
  }

  /**
   * What both records say, and what follows if they are joined. Say whether the user may see changes
   * that are still to come.
   */
  async compare(
    one: string,
    other: string,
    { access, seesPlans, said }: { access: Access; seesPlans: boolean; said: HrHeadSaid },
  ) {
    const ids = [one, other] as const;
    const rows = await this.database.connection
      .select({ id: person.id, learnerFrom: person.learnerFrom })
      .from(person)
      .where(inArray(person.id, [...ids]));
    const { isRelated, ending, guardians } = await this.family.joining(one, other);
    const today = this.clock.today();
    const shown = (periods: SectionPeriodOnRecord[]) =>
      seesPlans ? periods : withoutPlans(periods, today);
    const sections = await this.#sectionsAfter(one, other, said, seesPlans);
    const sides = [];
    for (const id of ids) {
      const { version, details } = await this.editing.open(id);
      const periods = await this.sections.of(id);
      sides.push({
        id,
        version,
        details,
        learnerFrom: rows.find((row) => row.id === id)!.learnerFrom,
        family: await this.family.of(id, access),
        periods: covering(shown(periods)).map(asMergePeriod),
      });
    }
    return {
      sides,
      ...(await this.duplicates.between(one, other)),
      isRelated,
      needsPrimaryGuardian: guardians.size === 2,
      endedTies: ending.map(({ id }) => id),
      sections,
    };
  }

  /**
   * Joins the records. Call it within `whileJoining`, after every module but attendance has done its
   * part: from then on, the merged record is no longer found. It refuses answers that
   * leave something open, or that would leave someone without what everyone needs.
   */
  async join(answers: Answers, said: HrHeadSaid): Promise<void> {
    const { keptId, mergedId, reason, sectionOf, primaryGuardianOf } = answers;
    const kept = await this.editing.open(keptId);
    const merged = await this.editing.open(mergedId);
    requireChoices(answers, kept.details, merged.details);
    const { guardians } = await this.family.joining(keptId, mergedId);
    const isEither = (id: string | null) => id === keptId || id === mergedId;
    if (guardians.size === 2 && !isEither(primaryGuardianOf)) {
      throw choiceNeeded(['primaryGuardianOf']);
    }
    const sections = await this.#sectionsAfter(keptId, mergedId, said);
    const holding = sections.length > 1 ? sectionOf : (sections[0]?.of ?? keptId);
    if (!holding || !isEither(holding)) throw choiceNeeded(['sectionOf']);

    const { connection } = this.database;
    const user = this.actor.get()!;
    const id = randomUUID();
    await connection.insert(merge).values({
      ...{ id, keptId, mergedId, reason },
      ...{ mergedAt: this.clock.now(), mergedBy: user.id, username: user.username },
    });
    await this.editing.join(keptId, mergedId, answers.choices, { id, reason });
    await this.spiritual.join(keptId, mergedId, { id, reason });
    await this.sections.join(mergedId, keptId, holding, said);
    await connection
      .update(departure)
      .set({ personId: keptId })
      .where(eq(departure.personId, mergedId));
    await this.family.join(mergedId, keptId, primaryGuardianOf);
    await this.duplicates.join(mergedId, keptId);

    const other = connection
      .select({
        learnerFrom: personRecord.learnerFrom,
        registeredAt: personRecord.registeredAt,
      })
      .from(personRecord)
      .where(eq(personRecord.id, mergedId));
    await connection
      .update(person)
      .set({
        // Both are of the day on which they really came first.
        learnerFrom: sql`least(${person.learnerFrom}, (SELECT learner_from FROM (${other}) other))`,
        registeredAt: sql`least(${person.registeredAt}, (SELECT registered_at FROM (${other}) other))`,
      })
      .where(eq(person.id, keptId));
    await connection
      .update(personRecord)
      .set({ mergedInto: keptId })
      .where(or(eq(personRecord.id, mergedId), eq(personRecord.mergedInto, mergedId)));
    await this.family.requireFitting(keptId);
    // Last, as in `Editing.save`. The Membership is already that of the kept record.
    const { birthDate } = (await this.editing.open(keptId)).details;
    if (birthDate && !answers.ageConfirmed) {
      if (!(await this.standings.fitsCategory(keptId, birthDate))) throw unlikeCategory();
    }
    // One of the two dates was wrong, and whatever followed from it as well.
    if (!isDeepStrictEqual(kept.details.birthDate, merged.details.birthDate)) {
      await this.standings.birthCorrected(keptId);
    }
  }

  /**
   * The Sections after a merge. A Section that the school decided holds against one that somebody was
   * only registered in, and a later decision against an earlier one, so that no merge undoes a
   * decision. If nothing was decided and they differ, there are two answers, for an officer to choose.
   * Nothing here depends on what is planned, or it would tell of that.
   */
  async #sectionsAfter(one: string, other: string, said: HrHeadSaid, seesPlans = true) {
    const today = this.clock.today();
    const [a, b] = [
      withoutPlans(await this.sections.of(one), today),
      withoutPlans(await this.sections.of(other), today),
    ];
    const holding = async (id: string) => {
      const { before, after } = await this.sections.joined(one, other, id, said);
      const periods = seesPlans
        ? covering([...after.holding, ...after.other])
        : joined(withoutPlans(before.holding, today), withoutPlans(before.other, today));
      return { of: id, periods: periods.map(asMergePeriod) };
    };
    const byDecision = lastDecisionIn(a).localeCompare(lastDecisionIn(b));
    if (byDecision !== 0) return [await holding(byDecision > 0 ? one : other)];
    if (agree(a, b, ({ sectionId }) => sectionId)) {
      const [first, second] = [firstDayOf(a), firstDayOf(b)];
      const isFirst = second === undefined || (first !== undefined && first <= second);
      return [await holding(isFirst ? one : other)];
    }
    return [await holding(one), await holding(other)];
  }
}

const asMergePeriod = ({ sectionId, startsOn, endsOn }: SectionPeriodOnRecord): MergePeriod => ({
  ...{ kind: 'section', value: sectionId, startsOn, endsOn },
});

/** When the last decision about a Section was recorded. Empty if there was none. */
const lastDecisionIn = (periods: readonly SectionPeriodOnRecord[]): string =>
  covering(periods)
    .map(({ decidedAt }) => decidedAt?.toISOString() ?? '')
    .sort()
    .at(-1) ?? '';

function requireChoices(
  { keptId, mergedId, choices }: Answers,
  kept: Parameters<typeof isContested>[0],
  merged: Parameters<typeof isContested>[1],
): void {
  const open = MergeField.options.filter((field) => {
    if (!isContested(kept, merged, field)) return false;
    const choice = choices[field];
    if (choice === 'both') return !canKeepBoth(field);
    return choice !== keptId && choice !== mergedId;
  });
  if (open.length > 0) throw choiceNeeded(open.map((field) => `choices.${field}`));
  const phones = new Set([...kept.phones, ...merged.phones]);
  if (choices.phones === 'both' && !ContactDetails.shape.phones.safeParse([...phones]).success) {
    throw new ApiError(
      HttpStatus.BAD_REQUEST,
      'merging.too_many_phones',
      'Together they have more phones than one person can have',
      [{ path: 'choices.phones', message: 'must be one of the two' }],
    );
  }
}

const choiceNeeded = (paths: string[]) =>
  new ApiError(
    HttpStatus.BAD_REQUEST,
    'merging.choice_needed',
    'The two records differ here, so an officer has to choose',
    paths.map((path) => ({ path, message: 'must be the id of one of the two people' })),
  );
