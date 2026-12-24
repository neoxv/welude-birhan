import { randomUUID } from 'node:crypto';
import { HttpStatus, Inject, Injectable } from '@nestjs/common';
import type { Access } from '@wbssms/shared/access';
import { daysAfter, type IsoDate, isMinor, type RecordedDate } from '@wbssms/shared/calendar';
import { FormType, paperIdKey } from '@wbssms/shared/membership';
import type {
  CorrectedFact,
  CorrectedField,
  MembershipCorrection,
  PossibleCorrections,
  PreviewOfCorrection,
  RecordedCorrection,
} from '@wbssms/shared/membership-corrections';
import { and, desc, eq, inArray, isNull } from 'drizzle-orm';
import { NoAccess, type User } from '../../platform/access.ts';
import { ApiError } from '../../platform/api-error.ts';
import { Clock } from '../../platform/clock.ts';
import { Database } from '../../platform/database/database.ts';
import { AuditTrail, SENSITIVE } from '../audit/index.ts';
import { LinkedPeople } from '../identity/index.ts';
import { People, type PersonOnDay } from '../people/index.ts';
import { evidenceIn, formIn } from './evidence.ts';
import { regularDaysBefore, yearsOf } from './decision-rules.ts';
import { objectionTo } from './form-rules.ts';
import {
  afterCorrection,
  changesCategory,
  isForm,
  isPermanent,
  ofLastMembership,
  type OnRecord,
  type Step,
  stepsIn,
  withComingOfAge,
} from './history.ts';
import { type FormToFile, Memberships } from './memberships.ts';
import { Periods } from './periods.ts';
import { calledOff, correction as correctionTable, decision, form, membership } from './tables.ts';

type Dates = Extract<MembershipCorrection, { kind: 'dates' }>;
/** Whatever changes how the Membership came to be what it is. */
type AboutSteps = Exclude<MembershipCorrection, { kind: 'paper_id' }>;
type FormStep = Step & { what: { form: FormToFile } };

/** Puts right what was copied wrongly from the papers of a Membership. */
@Injectable()
export class Corrections {
  constructor(
    @Inject(Database) private readonly database: Database,
    @Inject(Clock) private readonly clock: Clock,
    @Inject(AuditTrail) private readonly audit: AuditTrail,
    @Inject(People) private readonly people: People,
    @Inject(LinkedPeople) private readonly linkedPeople: LinkedPeople,
    @Inject(Memberships) private readonly memberships: Memberships,
    @Inject(Periods) private readonly periods: Periods,
  ) {}

  /** What this user can correct about the person. */
  async possible(personId: string, access: Access, user: User): Promise<PossibleCorrections> {
    const person = await this.people.requireFor(access, 'memberships.correct', personId);
    const blockedBy = await this.linkedPeople.objectionToDeciding(user.id, personId);
    const present = await this.memberships.current(personId);
    if (blockedBy || !present) {
      return {
        ...{ blockedBy, kinds: [], regularSince: null, laterMembershipFrom: null },
        ...{ forms: [], takesBack: null },
      };
    }
    const { steps } = await this.#onRecord(present.id);
    const last = lastToTakeBack(steps);
    const [first] = ofLastMembership(steps);
    return {
      blockedBy,
      kinds: ['paper_id', 'dates', 'form', ...(last ? (['taking_back'] as const) : [])],
      regularSince: regularForm(steps)?.on ?? null,
      laterMembershipFrom: first?.beginsAnew ? first.on : null,
      forms: steps.filter(isForm).map((step) => ({
        id: step.id,
        types:
          step === first && !last ? typesFor(person.birthDate, step.on) : [step.what.form.type],
      })),
      takesBack: last
        ? { category: last.categories[0]!.category, becomes: categoryBefore(steps, last) }
        : null,
    };
  }

  /** What the correction would change about the years as a Regular Member. */
  async preview(
    personId: string,
    correction: MembershipCorrection,
    access: Access,
    user: User,
  ): Promise<PreviewOfCorrection> {
    const { person, present } = await this.#requireMember(personId, access, user);
    const today = this.clock.today();
    const yearsIn = ({ categories, statuses }: OnRecord) =>
      yearsOf(regularDaysBefore(today, categories, statuses), today);
    if (correction.kind === 'paper_id') {
      const years = yearsIn((await this.#onRecord(present.id)).onRecord);
      return { regularYears: { old: years, new: years } };
    }
    const { onRecord, changed } = await this.#whatFollows(person, present.id, correction);
    return { regularYears: { old: yearsIn(onRecord), new: yearsIn(changed.after) } };
  }

  /** Records a correction with everything that follows from it, or nothing. */
  async record(
    personId: string,
    correction: MembershipCorrection,
    access: Access,
    user: User,
  ): Promise<void> {
    await this.database.transaction(async () => {
      await this.people.lock(personId);
      const { person, present } = await this.#requireMember(personId, access, user);
      const id = randomUUID();
      const before = await this.#facts(personId);
      const said =
        correction.kind === 'paper_id'
          ? await this.#givePaperId(present, correction)
          : await this.#goThroughAgain(person, present.id, correction, { id, userId: user.id });
      const changes = [...differences(before, await this.#facts(personId)), ...said];
      if (changes.length === 0) {
        throw refuse(HttpStatus.CONFLICT, 'membership.nothing_corrected', 'Nothing is different');
      }
      await this.database.connection.insert(correctionTable).values({
        ...{ id, membershipId: present.id, kind: correction.kind, reason: correction.reason },
        ...{ changes, recordedAt: this.clock.now(), recordedBy: user.id },
      });
      await this.audit.recordChange({
        action: 'membership.corrected',
        recordType: 'membership.correction',
        recordId: id,
        personId,
        // The same whatever it was, as for decisions. The names of the facts would tell too much.
        changes: { correction: SENSITIVE },
      });
    });
  }

  /** What was corrected about this person, the latest first. */
  async of(personId: string): Promise<RecordedCorrection[]> {
    const { id, kind, recordedAt, reason, changes } = correctionTable;
    const found = await this.database.connection
      .select({ id, kind, recordedAt, reason, changes })
      .from(correctionTable)
      .innerJoin(membership, eq(membership.id, correctionTable.membershipId))
      .where(eq(membership.personId, personId))
      .orderBy(desc(recordedAt));
    return found.map((one) => ({ ...one, recordedAt: one.recordedAt.toISOString() }));
  }

  /** A Member whom this user may correct. */
  async #requireMember(personId: string, access: Access, user: User) {
    const person = await this.people.requireFor(access, 'memberships.correct', personId);
    if (await this.linkedPeople.objectionToDeciding(user.id, personId)) {
      throw new NoAccess(['memberships.correct'], personId);
    }
    const present = await this.memberships.current(personId);
    if (!present) {
      throw refuse(HttpStatus.CONFLICT, 'membership.not_a_member', 'This is not a Member');
    }
    return { person, present };
  }

  async #givePaperId(
    present: { id: string; personId: string },
    { oldPaperId, isShared }: Extract<MembershipCorrection, { kind: 'paper_id' }>,
  ): Promise<CorrectedFact[]> {
    if (oldPaperId && !isShared) {
      const key = paperIdKey(oldPaperId);
      const isInUse = (await this.memberships.papers()).some(
        (other) =>
          other.personId !== present.personId &&
          other.oldPaperId !== null &&
          paperIdKey(other.oldPaperId) === key,
      );
      if (isInUse) {
        throw refuse(
          HttpStatus.CONFLICT,
          'membership.paper_id_in_use',
          'Somebody else has this old paper ID. Say so if the school did give it twice',
          'oldPaperId',
        );
      }
    }
    await this.database.connection
      .update(membership)
      .set({ oldPaperId })
      .where(eq(membership.id, present.id));
    return [];
  }

  /** The steps as they should have been and what comes out of them, or why that cannot be. */
  async #whatFollows(person: PersonOnDay, membershipId: string, correction: AboutSteps) {
    const { steps: old, plans, onRecord, toCheck } = await this.#onRecord(membershipId);
    const corrected = this.#corrected(old, correction, person.birthDate);
    const steps = { old, corrected, plans };
    const changed = afterCorrection(onRecord, steps, person.birthDate, this.clock.today());
    return { old, corrected, onRecord, toCheck, changed };
  }

  /** Corrects a step and stores what follows. Gives what is different about a Form. */
  async #goThroughAgain(
    person: PersonOnDay,
    membershipId: string,
    correction: AboutSteps,
    by: { id: string; userId: string },
  ): Promise<CorrectedFact[]> {
    const found = await this.#whatFollows(person, membershipId, correction);
    const { old, corrected, toCheck, changed } = found;
    const isStillThere = new Set(corrected.map(({ id }) => id));
    const removed = old.filter(({ id }) => !isStillThere.has(id)).map(({ id }) => id);
    const { connection } = this.database;
    if (removed.length > 0) {
      for (const table of [form, decision]) {
        await connection
          .update(table)
          .set({ correctedIn: by.id })
          .where(inArray(table.id, removed));
      }
    }
    for (const step of corrected.filter((one) => one.isCorrected).filter(isForm)) {
      await connection.insert(form).values({
        ...evidenceIn(step.what.form),
        ...{ id: step.id, membershipId, type: step.what.form.type },
        ...{ filedOn: step.on, recordedAt: step.recordedAt },
        // Who corrects the date has compared it with the paper.
        isDateToCheck: correction.kind === 'form' && toCheck.has(correction.formId),
      });
    }
    await connection
      .update(membership)
      .set({ joinedOn: corrected[0]!.on })
      .where(eq(membership.id, membershipId));
    await this.periods.setAside(changed.gone, by.id);
    const { before, after } = changed;
    await this.periods.saveCategories(membershipId, before.categories, after.categories);
    await this.periods.saveStatuses(membershipId, before.statuses, after.statuses);
    for (const decisionId of changed.calledOff) {
      await connection.insert(calledOff).values({
        ...{ id: randomUUID(), decisionId, reason: correction.reason },
        ...{ recordedAt: this.clock.now(), recordedBy: by.userId },
      });
    }
    if (correction.kind !== 'form') return [];
    const saidIn = (steps: Step[], id: string) => {
      const step = steps.find((one) => one.id === id);
      return step && isForm(step) ? factsIn(step.what.form) : {};
    };
    const replacing = corrected.find((step) => step.isCorrected && isForm(step))!;
    return differences(saidIn(old, correction.formId), saidIn(corrected, replacing.id));
  }

  /** The steps as they should have been. The first one is still that of joining. */
  #corrected(steps: Step[], correction: AboutSteps, birthDate: RecordedDate | null): Step[] {
    const [first] = steps;
    if (!first || !isForm(first)) throw laterForm();
    const today = this.clock.today();
    const aged = (some: Step[]) =>
      birthDate ? withComingOfAge(some, birthDate, daysAfter(today, 1)) : some;
    switch (correction.kind) {
      case 'dates':
        return aged(this.#withDates(steps, first, correction, birthDate));
      case 'form': {
        const step = steps.find(({ id }) => id === correction.formId);
        if (!step || !isForm(step)) throw laterForm();
        const { type } = correction.form;
        const mayBeAnother = step === ofLastMembership(steps)[0] && !lastToTakeBack(steps);
        if (type !== step.what.form.type && !mayBeAnother) throw laterForm();
        const next = as(step, { form: { ...correction.form, oldPaperId: null } });
        return aged(steps.map((one) => (one === step ? next : one)));
      }
      case 'taking_back': {
        const last = lastToTakeBack(steps);
        if (!last) {
          throw refuse(
            HttpStatus.CONFLICT,
            'membership.nothing_to_take_back',
            'The Category has not changed since they joined',
          );
        }
        return aged(steps.filter((step) => step !== last));
      }
    }
  }

  #withDates(
    steps: Step[],
    first: FormStep,
    { joinedOn, regularSince }: Dates,
    birthDate: RecordedDate | null,
  ): Step[] {
    const today = this.clock.today();
    if (joinedOn > today) {
      throw refuse(
        HttpStatus.BAD_REQUEST,
        'membership.joined_in_future',
        'Nobody can have joined after today',
        'joinedOn',
      );
    }
    const permanent = regularForm(steps);
    const [began] = ofLastMembership(steps);
    if (began?.beginsAnew) requireApart(began.on, permanent?.on, joinedOn, regularSince);
    if (!permanent) {
      if (regularSince) {
        throw refuse(
          HttpStatus.CONFLICT,
          'membership.never_regular',
          'No Permanent Form is on record',
          'regularSince',
        );
      }
      return withDay(steps, first, joinedOn);
    }
    const regular = regularSince ?? (permanent === first ? joinedOn : permanent.on);
    if (regular > today) {
      throw refuse(
        HttpStatus.BAD_REQUEST,
        'membership.not_yet',
        'It is to say what is so today',
        'regularSince',
      );
    }
    if (regular < joinedOn) {
      throw refuse(
        HttpStatus.BAD_REQUEST,
        'membership.regular_before_joining',
        'Nobody is Regular before they join',
        'regularSince',
      );
    }
    const later = steps.filter((step) => step !== first && step !== permanent);
    // They were Regular from the first day, so what is on record about the time before was wrong.
    if (regular === joinedOn) return [movedTo(permanent, joinedOn), ...later];
    if (permanent !== first) {
      return [movedTo(first, joinedOn), ...later, movedTo(permanent, regular)];
    }
    // They were something else first, for which no paper was copied.
    const isChild = birthDate !== null && isMinor(birthDate, joinedOn);
    const oldPaperId = null;
    const other: FormToFile = isChild
      ? { type: 'child', oldPaperId }
      : { type: 'temporary', basis: 'first_semester', completionVerified: false, oldPaperId };
    return [as(movedTo(first, joinedOn), { form: other }), ...later, movedTo(first, regular)];
  }

  async #onRecord(membershipId: string) {
    const { connection } = this.database;
    const forms = await connection
      .select()
      .from(form)
      .where(and(eq(form.membershipId, membershipId), isNull(form.correctedIn)));
    const decisions = await connection
      .select()
      .from(decision)
      .where(eq(decision.membershipId, membershipId));
    const onRecord = {
      categories: await this.periods.categories(membershipId),
      statuses: await this.periods.statuses(membershipId),
    };
    const joinedWith = await connection
      .select({ joinedOn: membership.joinedOn })
      .from(membership)
      .where(eq(membership.mergedInto, membershipId));
    const steps = stepsIn(
      onRecord,
      new Map(forms.map((row) => [row.id, { form: formIn(row), recordedAt: row.recordedAt }])),
      new Map(decisions.map((row) => [row.id, row])),
      new Set(joinedWith.map(({ joinedOn }) => joinedOn)),
      this.clock.today(),
    );
    const toCheck = new Set(forms.filter((row) => row.isDateToCheck).map(({ id }) => id));
    return { ...steps, onRecord, toCheck };
  }

  /** What is so today, as far as a correction can change it. */
  async #facts(personId: string): Promise<Facts> {
    const { id, joinedOn, oldPaperId, category, status, probationEndsOn } =
      (await this.memberships.current(personId))!;
    const { steps } = await this.#onRecord(id);
    const regularSince = regularForm(steps)?.on ?? null;
    return { oldPaperId, joinedOn, regularSince, category, status, probationEndsOn };
  }
}

type Facts = Partial<Record<CorrectedField, string | boolean | null>>;

const factsIn = (filed: FormToFile): Facts => {
  const { completionVerified, formerSchool, letterReference, ...rest } = evidenceIn(filed);
  const { churchEducation, decisionReference } = rest;
  return {
    ...{ type: filed.type, completionVerified, formerSchool, letterReference },
    ...{ churchEducation, decisionReference },
  };
};

const differences = (before: Facts, after: Facts): CorrectedFact[] =>
  (Object.keys({ ...before, ...after }) as CorrectedField[])
    .map((field) => ({ field, old: before[field] ?? null, new: after[field] ?? null }))
    .filter((change) => change.old !== change.new);

/** The last change of the Category that a paper led to. Turning 18 follows from the birth date. */
const lastToTakeBack = (steps: readonly Step[]): Step | undefined => {
  const [, ...later] = ofLastMembership(steps);
  const last = later.findLast(changesCategory);
  return last && last.categories.length > 0 ? last : undefined;
};

/** The Form with which they became Regular, in the Membership that counts today. */
const regularForm = (steps: readonly Step[]): FormStep | undefined =>
  ofLastMembership(steps).filter(isForm).find(isPermanent);

/**
 * An HR Head said that a later Membership is right from the day on which it began. That day is not
 * one that was copied from a paper of this Membership, and what the days mean depends on it.
 */
function requireApart(
  began: IsoDate,
  regular: IsoDate | undefined,
  joinedOn: IsoDate,
  regularSince: IsoDate | null,
): void {
  const refused = (field: 'joinedOn' | 'regularSince') =>
    refuse(
      HttpStatus.CONFLICT,
      'membership.joined_from_two',
      `Two Memberships were joined, and the later one counts from ${began}. That day stays`,
      field,
    );
  if (joinedOn >= began) throw refused('joinedOn');
  if (regular === undefined || regularSince === null || regularSince === regular) return;
  if (regular === began || regularSince <= began) throw refused('regularSince');
}

const categoryBefore = (steps: readonly Step[], step: Step) =>
  steps.slice(0, steps.indexOf(step)).findLast(({ categories }) => categories.length > 0)!
    .categories[0]!.category;

/** The Forms that someone of this age could have filed as their first one on a day. */
const typesFor = (birthDate: RecordedDate | null, day: IsoDate) =>
  FormType.options.filter(
    (type) => !objectionTo(type, { birthDate, isLearner: true, category: null, status: null }, day),
  );

/** The same Form, but as it should have been: another row, beside which the old one is kept. */
const as = (step: FormStep, what: { form: FormToFile }): FormStep => ({
  ...step,
  ...{ id: randomUUID(), what, isCorrected: true, wrongForm: step.wrongForm ?? step.what.form },
});
const movedTo = (step: FormStep, on: IsoDate): FormStep =>
  step.on === on ? step : { ...as(step, step.what), on };
const withDay = (steps: Step[], step: FormStep, on: IsoDate): Step[] =>
  steps.map((one) => (one === step ? movedTo(step, on) : one));

const laterForm = () =>
  refuse(
    HttpStatus.CONFLICT,
    'membership.other_form_not_possible',
    'The Category changed again after this Form. Take that back first',
  );

const refuse = (
  status: HttpStatus,
  code: `membership.${string}`,
  message: string,
  field?: 'oldPaperId' | 'joinedOn' | 'regularSince',
) => new ApiError(status, code, message, field ? [{ path: field, message }] : undefined);
