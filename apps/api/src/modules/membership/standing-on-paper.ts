import { randomUUID } from 'node:crypto';
import {
  daysAfter,
  type IsoDate,
  isMinor,
  monthsAfter,
  type RecordedDate,
  spanOf,
} from '@wbssms/shared/calendar';
import type { StatusDecision } from '@wbssms/shared/decisions';
import type { Category } from '@wbssms/shared/standing';
import { placeFor, withChange } from '../../platform/database/periods.ts';
import { statusesDecided } from './decision-rules.ts';
import type { ExistingMember } from './existing-members.ts';
import { categoryFrom, statusesAfterPermanentForm, statusesFrom } from './form-rules.ts';
import type { FormToFile } from './memberships.ts';
import {
  type CategoryPeriod,
  newPeriod,
  type NewStatuses,
  type StatusPeriod,
  statusPeriods,
} from './periods.ts';
import type { decision } from './tables.ts';

type Permanent = Extract<FormToFile, { type: 'permanent' }>;

/** All that is to be recorded about a Membership that began on paper. */
export interface StandingOnPaper {
  forms: { id: string; form: FormToFile; filedOn: IsoDate }[];
  decisions: Omit<typeof decision.$inferSelect, 'membershipId' | 'recordedAt'>[];
  categories: CategoryPeriod[];
  statuses: StatusPeriod[];
}

/**
 * Turns what the papers say of a Member, to whom `checkExistingMember` had no objection, into the
 * Forms, decisions and periods that would be on record if they had been in the system all along.
 *
 * Where the papers and what follows from the Forms differ, the papers win: the present Category and
 * Status are always those of the row. What they do not tell is never made up beyond that: the day on
 * which someone became Special Regular is unknown, so that begins today.
 */
export function standingOnPaper(
  member: ExistingMember,
  birthDate: RecordedDate,
  today: IsoDate,
): StandingOnPaper {
  const joinedOn = member.joinedOn.date;
  const history = new History(today);
  const isRegular = member.category === 'regular' || member.category === 'special_regular';
  const regularFrom = isRegular ? (member.regularSince?.date ?? joinedOn) : undefined;
  const cameOfAge = comingOfAge(birthDate);
  const wasChild = isMinor(birthDate, joinedOn);

  const permanent = regularFrom ? { form: permanentForm(member), on: regularFrom } : undefined;
  if (member.category === 'honorary') {
    history.file(
      { type: 'honorary', decisionReference: member.honoraryDecision!, oldPaperId: null },
      joinedOn,
    );
  } else if (member.category === 'child' || (wasChild && isAdvanced(member, cameOfAge, today))) {
    history.file({ type: 'child', oldPaperId: null }, joinedOn);
    // Known from the birth date, as it would have been without any paper.
    if (member.category !== 'child' && cameOfAge < (regularFrom ?? daysAfter(today, 1))) {
      history.becomeCandidate(cameOfAge);
    }
  } else if (member.formerSchool || regularFrom !== joinedOn) {
    history.file(temporaryForm(member), joinedOn);
  }

  // A Permanent Form does not end a leave or suspension, so one from before it goes on.
  const since = member.statusSince?.date;
  const isDecidedFirst =
    permanent &&
    since !== undefined &&
    since < permanent.on &&
    (member.status === 'on_leave' || member.status === 'suspended');
  if (isDecidedFirst) history.decide(member, since);
  if (permanent) history.filePermanent(permanent.form, permanent.on);
  if (!isDecidedFirst) history.decide(member, since);
  if (member.category === 'special_regular') {
    history.becomeSpecial(member.status === 'terminated' ? since! : today, regularFrom!);
  }
  return history.told;
}

/** Whether someone who joined as a child went on by a Child Form, and not by a Temporary one. */
const isAdvanced = (
  { category, status, formerSchool }: ExistingMember,
  cameOfAge: IsoDate,
  today: IsoDate,
): boolean =>
  !formerSchool && (category !== 'candidate' || (status !== 'probation' && cameOfAge <= today));

/** The first day on which someone is certainly 18. */
const comingOfAge = (birthDate: RecordedDate): IsoDate => {
  const day = monthsAfter(spanOf(birthDate).last, 18 * 12);
  return isMinor(birthDate, day) ? daysAfter(day, 1) : day;
};

const temporaryForm = ({
  formerSchool,
  transferLetter,
  completionVerified,
}: ExistingMember): FormToFile =>
  formerSchool
    ? {
        ...{ type: 'temporary', basis: 'transfer', formerSchool },
        ...{ letterReference: transferLetter!, oldPaperId: null },
      }
    : { type: 'temporary', basis: 'first_semester', completionVerified, oldPaperId: null };

const permanentForm = ({ completionVerified, churchEducation }: ExistingMember): Permanent => ({
  ...{ type: 'permanent', completionVerified, believerDeclared: true, bylawsAccepted: true },
  clergy: churchEducation ? { churchEducation } : null,
  oldPaperId: null,
});

/** Records one thing after the other, as the routes for Forms and decisions would have. */
class History {
  readonly told: StandingOnPaper = { forms: [], decisions: [], categories: [], statuses: [] };
  readonly #today: IsoDate;

  constructor(today: IsoDate) {
    this.#today = today;
  }

  /** The Form with which the Membership began. */
  file(form: FormToFile, filedOn: IsoDate): void {
    const source = this.#keep(form, filedOn);
    this.#setCategory(categoryFrom[form.type], newPeriod(source, filedOn));
    this.#setStatuses(statusPeriods(statusesFrom(form, filedOn), source));
  }

  filePermanent(form: Permanent, filedOn: IsoDate): void {
    const present = this.#statusOn(filedOn);
    const source = this.#keep(form, filedOn);
    this.#setCategory('regular', newPeriod(source, filedOn));
    const statuses = present
      ? statusesAfterPermanentForm(form, present, filedOn)
      : statusesFrom(form, filedOn);
    if (statuses) this.#setStatuses(statusPeriods(statuses, source));
  }

  /** At 18, without a Form. */
  becomeCandidate(from: IsoDate): void {
    const id = randomUUID();
    this.#setCategory('candidate', {
      ...{ id, changeId: id, startsOn: from, changedOn: from },
      ...{ endsOn: null, replacedBy: null, formId: null, decisionId: null },
    });
  }

  becomeSpecial(day: IsoDate, regularFrom: IsoDate): void {
    // Someone who left was Special Regular before that, if they were Regular for a day at least.
    const before = daysAfter(day, -1);
    const startsOn = day < this.#today && before > regularFrom ? before : day;
    const id = randomUUID();
    this.told.decisions.push({ ...NOTHING_DECIDED, id, category: 'special_regular', startsOn });
    this.#setCategory('special_regular', newPeriod({ decisionId: id }, startsOn));
  }

  /** The present Status, unless the Forms led to it already. */
  decide(member: ExistingMember, since: IsoDate | undefined): void {
    const { status, statusUntil, statusReason, statusDecision, terminationReason } = member;
    const present = this.#statusOn(this.#today)!;
    const last = this.told.forms.at(-1)!;
    const isExplained = statusReason !== null || statusDecision !== null;
    if (status === 'probation' && !statusDecision) {
      this.#prolongProbation(member, last);
      return;
    }
    const isKnown = present.status === status && !(since && since > present.startsOn);
    if (status === 'active' && isKnown && !isExplained) return;

    const id = randomUUID();
    const startsOn = since ?? last.filedOn;
    this.told.decisions.push({
      ...NOTHING_DECIDED,
      ...{ id, status, startsOn, endsOn: statusUntil, reason: statusReason },
      ...{ decisionReference: statusDecision, letterReference: member.terminationLetter },
      terminationReasonId: terminationReason?.id ?? null,
    });
    const decided = { kind: 'status', status, startsOn, endsOn: statusUntil } as StatusDecision;
    this.#setStatuses(statusPeriods(statusesDecided(decided, member.category), { decisionId: id }));
  }

  /** The Probation that began with a Form still lasts, though it may have been meant to be over. */
  #prolongProbation(
    { category, statusUntil }: ExistingMember,
    { id, filedOn }: StandingOnPaper['forms'][number],
  ): void {
    const present = this.#statusOn(this.#today)!;
    if (present.status === 'probation' && !statusUntil) return;
    const probation = this.told.statuses.findLast(({ status }) => status === 'probation');
    const { startsOn, probationEndsOn: meant } = probation ?? {
      startsOn: filedOn,
      probationEndsOn: null,
    };
    const statuses: NewStatuses = [
      { status: 'probation', startsOn, probationEndsOn: statusUntil ?? meant },
      ...(statusUntil && category !== 'candidate'
        ? [{ status: 'active' as const, startsOn: daysAfter(statusUntil, 1) }]
        : []),
    ];
    const kept = this.told.statuses.filter((period) => period.startsOn < startsOn);
    this.told.statuses = kept;
    this.#setStatuses(statusPeriods(statuses, { formId: id, filedOn }));
  }

  #keep(form: FormToFile, filedOn: IsoDate) {
    const id = randomUUID();
    this.told.forms.push({ id, form, filedOn });
    return { formId: id, filedOn };
  }

  #statusOn(day: IsoDate): StatusPeriod | undefined {
    return placeFor(this.told.statuses, day, this.#today).present;
  }

  #setCategory(category: Category, period: Omit<CategoryPeriod, 'category'>): void {
    this.told.categories = withChange(this.told.categories, [{ ...period, category }], this.#today);
  }

  #setStatuses(periods: [StatusPeriod, ...StatusPeriod[]]): void {
    this.told.statuses = withChange(this.told.statuses, periods, this.#today);
  }
}

const NOTHING_DECIDED = {
  ...{ status: null, category: null, endsOn: null, terminationReasonId: null },
  ...{ reason: null, decisionReference: null, letterReference: null },
};
