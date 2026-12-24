import { randomUUID } from 'node:crypto';
import { HttpStatus, Inject, Injectable } from '@nestjs/common';
import type { Access } from '@wbssms/shared/access';
import type { IsoDate } from '@wbssms/shared/calendar';
import { type Form, FormType, type Membership } from '@wbssms/shared/membership';
import { and, desc, eq, inArray, isNull, sql } from 'drizzle-orm';
import { QueryBuilder } from 'drizzle-orm/pg-core';
import { ApiError } from '../../platform/api-error.ts';
import { Clock } from '../../platform/clock.ts';
import { coversDay } from '../../platform/database/covers-day.ts';
import { Database } from '../../platform/database/database.ts';
import { type Period, placeFor, withoutPlans } from '../../platform/database/periods.ts';
import { AuditTrail, changesBetween, RecordNames } from '../audit/index.ts';
import { CardCodes } from '../cards/index.ts';
import { People, type PersonOnDay, Registration, Standings } from '../people/index.ts';
import { Sections } from '../settings/index.ts';
import { refusedDate } from './decision-rules.ts';
import {
  categoryFrom,
  fitsCategory,
  hasLeft,
  objectionTo,
  sectionNeeded,
  statusesAfterPermanentForm,
  statusesFrom,
} from './form-rules.ts';
import { MemberNumbers } from './member-numbers.ts';
import { Periods } from './periods.ts';
import { categoryPeriod, form as formTable, isOf, membership, statusPeriod } from './tables.ts';

/** A Form as it is filed. Only an import may say that a completion could not be verified. */
export type FormToFile = Form extends infer F
  ? F extends { completionVerified: true }
    ? Omit<F, 'completionVerified'> & { completionVerified: boolean }
    : F
  : never;

type Current = NonNullable<Awaited<ReturnType<Memberships['current']>>>;

/** Who is a Member, in what standing, and under which number. */
@Injectable()
export class Memberships {
  constructor(
    @Inject(Database) private readonly database: Database,
    @Inject(Clock) private readonly clock: Clock,
    @Inject(AuditTrail) private readonly audit: AuditTrail,
    @Inject(People) private readonly people: People,
    @Inject(Registration) private readonly registration: Registration,
    @Inject(Sections) private readonly sections: Sections,
    @Inject(MemberNumbers) private readonly numbers: MemberNumbers,
    @Inject(Periods) private readonly periods: Periods,
    @Inject(CardCodes) private readonly cardCodes: CardCodes,
    @Inject(Standings) standings: Standings,
    @Inject(RecordNames) names: RecordNames,
  ) {
    standings.register(standingOn, async (personId, birthDate) => {
      const present = await this.current(personId);
      if (!present) return true;
      const cameByAge = (await this.cameByAge([personId])).has(personId);
      return fitsCategory({ ...present, cameByAge }, birthDate, this.clock.today());
    });
    names.register('people.person', {
      namesOf: (ids) => this.#numbersOf(ids),
      idOf: (memberNumber) => this.#personWith(memberNumber),
      everyIdOf: (id) => this.people.everyIdOf(id),
    });
  }

  /**
   * Files a Form for someone on record. A Learner becomes a Member with a new number; a Child or
   * Candidate becomes Regular and keeps theirs. Everything is saved in one transaction, or nothing.
   * `joinedOn` is for an import: the day in the past on which someone became a Member.
   */
  async file(
    personId: string,
    form: FormToFile,
    access: Access,
    { joinedOn }: { joinedOn?: IsoDate } = {},
  ): Promise<{ memberNumber: string }> {
    return this.database.transaction(async () => {
      // Of two officers with a Form for the same person, the second sees what the first has done.
      await this.people.lock(personId);
      const person = await this.people.requireFor(access, 'people.register', personId);
      const day = joinedOn ?? this.clock.today();
      if (day > this.clock.today()) {
        throw new ApiError(
          HttpStatus.BAD_REQUEST,
          'membership.joined_in_future',
          'Nobody can have joined after today',
        );
      }
      const present = await this.current(personId);
      if (present) await this.#requireDay(present, day);
      const objection = objectionTo(form.type, person, day);
      if (objection) throw objection;
      return present
        ? this.#makeRegular(present, form as Extract<FormToFile, { type: 'permanent' }>, day)
        : this.#begin(person, form, day);
    });
  }

  /** The Forms that this person may file today. */
  formsFor(person: PersonOnDay): FormType[] {
    return FormType.options.filter((type) => !objectionTo(type, person, this.clock.today()));
  }

  /**
   * The Membership as it is today, with its Forms. Null for whoever has none. Without `withPlans`, it
   * does not tell that the Status is to end sooner through a decision that is still to come.
   */
  async of(
    personId: string,
    { withPlans }: { withPlans: boolean },
  ): Promise<Required<Membership> | null> {
    const current = await this.current(personId);
    if (!current) return null;
    const today = this.clock.today();
    const statuses = await this.periods.statuses(current.id);
    const { present } = placeFor(
      withPlans ? statuses : withoutPlans(statuses, today),
      today,
      today,
    );
    const forms = await this.database.connection
      .select({
        id: formTable.id,
        type: formTable.type,
        filedOn: formTable.filedOn,
        completionVerified: formTable.completionVerified,
        formerSchool: formTable.formerSchool,
        letterReference: formTable.letterReference,
        churchEducation: formTable.churchEducation,
        decisionReference: formTable.decisionReference,
      })
      .from(formTable)
      .where(eq(formTable.membershipId, current.id))
      .orderBy(desc(formTable.filedOn), desc(formTable.recordedAt));
    return { ...current, statusUntil: present!.endsOn, forms };
  }

  /** By what everyone is known on paper, to compare many people with. For users of the whole school. */
  papers(): Promise<{ personId: string; memberNumber: string; oldPaperId: string | null }[]> {
    const { personId, memberNumber, oldPaperId } = membership;
    return this.database.connection.select({ personId, memberNumber, oldPaperId }).from(membership);
  }

  /** The id of the Membership of this person, if they have one. */
  async idOf(personId: string): Promise<string | undefined> {
    const [found] = await this.database.connection
      .select({ id: membership.id })
      .from(membership)
      .where(isOf(personId));
    return found?.id;
  }

  /** The row, with today's Category and Status. */
  async current(personId: string) {
    const today = this.clock.today();
    const [found] = await this.database.connection
      .select({
        id: membership.id,
        personId: membership.personId,
        memberNumber: membership.memberNumber,
        joinedOn: membership.joinedOn,
        oldPaperId: membership.oldPaperId,
        category: categoryPeriod.category,
        categorySince: categoryPeriod.startsOn,
        status: statusPeriod.status,
        statusSince: statusPeriod.startsOn,
        probationEndsOn: statusPeriod.probationEndsOn,
      })
      .from(membership)
      .innerJoin(categoryPeriod, joinedOnDay(categoryPeriod, today))
      .innerJoin(statusPeriod, joinedOnDay(statusPeriod, today))
      .where(isOf(personId));
    return found;
  }

  /** Those of these people who are Candidates today because they turned 18, and not by a Form. */
  async cameByAge(personIds: string[]): Promise<Set<string>> {
    if (personIds.length === 0) return new Set();
    const found = await this.database.connection
      .select({ personId: membership.personId })
      .from(membership)
      .innerJoin(categoryPeriod, joinedOnDay(categoryPeriod, this.clock.today()))
      .where(
        and(
          inArray(membership.personId, personIds),
          eq(categoryPeriod.category, 'candidate'),
          isNull(categoryPeriod.formId),
          isNull(categoryPeriod.decisionId),
        ),
      );
    return new Set(found.map(({ personId }) => personId));
  }

  /** The day of a Form that follows another is bound by the same rule as that of a decision. */
  async #requireDay({ id, status }: Current, day: IsoDate): Promise<void> {
    const changing: Period[][] = [
      await this.periods.categories(id),
      ...(status === 'probation' ? [await this.periods.statuses(id)] : []),
    ];
    for (const periods of changing) {
      const { problem } = placeFor(periods, day, this.clock.today());
      if (problem) throw refusedDate(problem);
    }
    // Only an import files a Form for a day in the past.
    const { present } = placeFor(await this.periods.statuses(id), day, this.clock.today());
    if (present?.status === 'terminated') throw hasLeft();
  }

  async #begin(person: PersonOnDay, form: FormToFile, joinedOn: IsoDate) {
    const sectionId = person.sectionId ?? (await this.registration.placeInSection(person));
    if (!sectionId) throw sectionNeeded();
    const { letter } = await this.sections.require(sectionId);
    // A Learner keeps the code they have. Before the number, for which others may have to wait.
    await this.cardCodes.giveTo([person.id]);
    const memberNumber = await this.numbers.issue(letter, joinedOn);
    const id = randomUUID();
    const { oldPaperId } = form;
    await this.database.connection
      .insert(membership)
      .values({ id, personId: person.id, joinedOn, memberNumber, oldPaperId });
    const formId = await this.#saveForm(id, form, joinedOn);
    const category = categoryFrom[form.type];
    const statuses = statusesFrom(form, joinedOn);
    const source = { formId, filedOn: joinedOn };
    await this.periods.setCategory(id, { category, startsOn: joinedOn }, source);
    await this.periods.setStatuses(id, statuses, source);
    await this.#log(person.id, formId, form, null, {
      memberNumber,
      joinedOn,
      oldPaperId,
      category,
      status: statuses[0].status,
      probationEndsOn: statuses[0].probationEndsOn ?? null,
    });
    return { memberNumber };
  }

  async #makeRegular(
    present: Current,
    form: Extract<FormToFile, { type: 'permanent' }>,
    day: IsoDate,
  ) {
    const { id, memberNumber } = present;
    const oldPaperId = form.oldPaperId ?? present.oldPaperId;
    if (oldPaperId !== present.oldPaperId) {
      await this.database.connection
        .update(membership)
        .set({ oldPaperId })
        .where(eq(membership.id, id));
    }
    const formId = await this.#saveForm(id, form, day);
    const category = categoryFrom[form.type];
    const source = { formId, filedOn: day };
    await this.periods.setCategory(id, { category, startsOn: day }, source);
    const statuses = statusesAfterPermanentForm(form, present, day);
    if (statuses) await this.periods.setStatuses(id, statuses, source);
    const after = (await this.current(present.personId))!;
    await this.#log(present.personId, formId, form, present, after);
    return { memberNumber };
  }

  async #saveForm(membershipId: string, form: FormToFile, filedOn: IsoDate): Promise<string> {
    const id = randomUUID();
    await this.database.connection.insert(formTable).values({
      ...evidenceIn(form),
      id,
      membershipId,
      type: form.type,
      filedOn,
      recordedAt: this.clock.now(),
    });
    return id;
  }

  /**
   * One entry for the Form and what followed from it. Auditors, who read the log, may not see the
   * standing of a person: they learn the Member Number and which fields changed.
   */
  async #log(
    personId: string,
    formId: string,
    form: FormToFile,
    before: Logged | null,
    after: Logged,
  ): Promise<void> {
    await this.audit.recordChange({
      action: 'membership.form_filed',
      recordType: 'membership.form',
      recordId: formId,
      personId,
      changes: {
        ...(!before &&
          changesBetween(null, { memberNumber: after.memberNumber }, { sensitive: [] })),
        ...changesBetween(before && logged(before), logged(after), { sensitive: 'all' }),
        ...changesBetween(null, { type: form.type, ...evidenceIn(form) }, { sensitive: 'all' }),
      },
    });
  }

  /** By the ids that were asked for, which may be those of records that were joined with another. */
  async #numbersOf(ids: string[]): Promise<Map<string, string>> {
    if (ids.length === 0) return new Map();
    const presentIds = await this.people.presentIds(ids);
    const present = new Map(ids.map((id) => [id, presentIds.get(id) ?? id]));
    const found = await this.database.connection
      .select({ personId: membership.personId, memberNumber: membership.memberNumber })
      .from(membership)
      .where(
        and(inArray(membership.personId, [...present.values()]), isNull(membership.mergedInto)),
      );
    const numbers = new Map(found.map(({ personId, memberNumber }) => [personId, memberNumber]));
    return new Map(
      [...present].flatMap(([id, presentId]) => {
        const number = numbers.get(presentId);
        return number ? [[id, number]] : [];
      }),
    );
  }

  /** Whose number this is, in capital letters or not, with the hyphen or without. */
  async #personWith(memberNumber: string): Promise<string | undefined> {
    const plain = memberNumber.replaceAll('-', '').toUpperCase();
    const [found] = await this.database.connection
      .select({ personId: membership.personId })
      .from(membership)
      .where(eq(sql`replace(${membership.memberNumber}, '-', '')`, plain));
    return found?.personId;
  }
}

/** What the register shows of every Member on a day. See `Standings` in the people module. */
const standingOn = (day: IsoDate) =>
  new QueryBuilder()
    .select({
      person_id: membership.personId,
      member_number: membership.memberNumber,
      old_paper_id: membership.oldPaperId,
      other_numbers: earlier('member_number', 'other_numbers'),
      other_paper_ids: earlier('old_paper_id', 'other_paper_ids'),
      category: categoryPeriod.category,
      status: statusPeriod.status,
    })
    .from(membership)
    .innerJoin(categoryPeriod, joinedOnDay(categoryPeriod, day))
    .innerJoin(statusPeriod, joinedOnDay(statusPeriod, day))
    .getSQL();

/** Of the Memberships that were joined with this one. Worked out only by a query that reads it. */
const earlier = (column: 'member_number' | 'old_paper_id', name: string) =>
  sql<string[]>`ARRAY(
    SELECT earlier.${sql.identifier(column)} FROM membership.membership earlier
    WHERE earlier.merged_into = ${membership.id} AND earlier.${sql.identifier(column)} IS NOT NULL
  )`.as(name);

const joinedOnDay = (period: typeof categoryPeriod | typeof statusPeriod, day: IsoDate) =>
  and(eq(period.membershipId, membership.id), coversDay(period, day));

type Logged = Pick<
  Current,
  'memberNumber' | 'joinedOn' | 'oldPaperId' | 'category' | 'status' | 'probationEndsOn'
>;
const logged = ({ joinedOn, oldPaperId, category, status, probationEndsOn }: Logged) => ({
  ...{ joinedOn, oldPaperId, category, status, probationEndsOn },
});

/** What a Form says, in the columns of its row. */
function evidenceIn(form: FormToFile) {
  const transfer = form.type === 'temporary' && form.basis === 'transfer' ? form : undefined;
  const permanent = form.type === 'permanent' ? form : undefined;
  return {
    completionVerified: 'completionVerified' in form ? form.completionVerified : null,
    formerSchool: transfer?.formerSchool ?? null,
    letterReference: transfer?.letterReference ?? null,
    believerDeclared: permanent?.believerDeclared ?? null,
    bylawsAccepted: permanent?.bylawsAccepted ?? null,
    churchEducation: permanent?.clergy?.churchEducation ?? null,
    decisionReference: form.type === 'honorary' ? form.decisionReference : null,
  };
}
