import { HttpStatus } from '@nestjs/common';
import {
  daysBetween,
  type IsoDate,
  isMinor,
  type RecordedDate,
  spanOf,
} from '@wbssms/shared/calendar';
import { referencesFor, StatusDecision } from '@wbssms/shared/decisions';
import type { FormType } from '@wbssms/shared/membership';
import type { Category, Status } from '@wbssms/shared/standing';
import { ApiError } from '../../platform/api-error.ts';
import { placeFor } from '../../platform/database/periods.ts';
import {
  categoryChangedLater,
  objectionToLateEnd,
  objectionToRegularTime,
  refusedDate,
} from './decision-rules.ts';
import { objectionTo, sectionNeeded } from './form-rules.ts';

/** A Membership that began on paper, as the papers tell it. What they do not tell is null. */
export interface ExistingMember {
  joinedOn: RecordedDate;
  oldPaperId: string | null;
  category: Category;
  /** Of the first semester of Year 1 for a Candidate, otherwise of Year 2. */
  completionVerified: boolean;
  /** For whoever is or was Regular. Null if it was the day of joining. */
  regularSince: RecordedDate | null;
  believerDeclared: boolean | null;
  bylawsAccepted: boolean | null;
  churchEducation: string | null;
  formerSchool: string | null;
  transferLetter: string | null;
  honoraryDecision: string | null;
  status: Status;
  statusSince: RecordedDate | null;
  /** The last day. */
  statusUntil: IsoDate | null;
  statusReason: string | null;
  statusDecision: string | null;
  terminationReason: { id: string; code: string | null } | null;
  terminationLetter: string | null;
}

/** Why something about an existing Member cannot be right. */
export interface Objection {
  field: keyof ExistingMember;
  code: string;
}

/**
 * Checks someone who has long been a Member by the rules for Forms and decisions, as far as these are
 * about what someone is and not about who records it when. `member` has the days to record: where a
 * date is known only roughly, a day that it may stand for and that the rules allow.
 *
 * Without a birth date, what depends on the age is left unchecked.
 */
export function checkExistingMember(
  typed: ExistingMember,
  person: { sectionId: string | null; birthDate: RecordedDate | null },
  today: IsoDate,
): { member: ExistingMember; objections: Objection[] } {
  const objections: Objection[] = [];
  const object: Objecting = (field, error) => {
    if (error) objections.push({ field, code: error.code });
  };
  const member = { ...typed };
  if (person.birthDate && !person.sectionId) object('joinedOn', sectionNeeded());
  if (checkJoining(member, person.birthDate, today, object)) {
    checkCategory(member, person.birthDate, today, object);
    checkStatus(member, person.birthDate, today, object);
  }
  return { member, objections };
}

type Objecting = (field: keyof ExistingMember, error: ApiError | undefined) => void;
type Rule = (day: IsoDate) => ApiError | undefined;

const isRegular = ({ category }: ExistingMember) =>
  category === 'regular' || category === 'special_regular';

/** Nothing speaks of a decision, so the Forms led to this Status. */
const isActiveByForm = ({ status, statusReason, statusDecision }: ExistingMember) =>
  status === 'active' && !statusReason && !statusDecision;

/** The Form with which people of a Category became Members. Whoever is Regular now had two. */
const beganWith = {
  child: 'child',
  candidate: 'temporary',
  regular: 'temporary',
  special_regular: 'temporary',
  honorary: 'honorary',
} as const satisfies Record<Category, FormType>;

/** Whether this Form could be filed on a day by someone who was not a Member yet. */
const firstForm =
  (type: FormType, birthDate: RecordedDate | null): Rule =>
  (day) =>
    birthDate
      ? objectionTo(type, { birthDate, isLearner: true, category: null, status: null }, day)
      : undefined;

/** Chooses the day of joining, and says whether it is known well enough to go on. */
function checkJoining(
  member: ExistingMember,
  birthDate: RecordedDate | null,
  today: IsoDate,
  object: Objecting,
): boolean {
  const { joinedOn, category, regularSince, statusSince } = member;
  const { first, last } = spanOf(joinedOn);
  if (first > today) {
    object('joinedOn', refuse('membership.joined_in_future', 'Nobody can have joined after today'));
    return false;
  }
  // What followed may lie in the same year, so joining was not after it.
  const until = [regularSince, statusSince]
    .flatMap((later) => (later ? [spanOf(later).last] : []))
    .filter((end) => end >= first)
    .reduce((earliest, end) => (end < earliest ? end : earliest), today);
  const wasRegularAtOnce = isRegular(member) && !regularSince;
  // Someone who is Regular now may have joined as a child, long before the Permanent Form.
  const type = wasRegularAtOnce ? 'permanent' : beganWith[category];
  // Whoever is Active by the Form with which they joined has been so since that day.
  const activeSince =
    isActiveByForm(member) && !regularSince && statusSince && isWithin(statusSince.date, joinedOn)
      ? [statusSince.date]
      : [];
  const { day, objection } = chosenDay(
    wasRegularAtOnce ? [last] : [...activeSince, joinedOn.date, last, first],
    { from: first, until },
    firstForm(type, birthDate),
  );
  member.joinedOn = { ...joinedOn, date: day };
  if (objection && wasRegularAtOnce && !firstForm('temporary', birthDate)(day)) {
    object(
      'regularSince',
      refuse('membership.regular_since_needed', 'They joined under 18, so became Regular later'),
    );
  } else object('joinedOn', objection);
  return !objection;
}

function checkCategory(
  member: ExistingMember,
  birthDate: RecordedDate | null,
  today: IsoDate,
  object: Objecting,
): void {
  if (isRegular(member)) {
    const { regularSince, joinedOn, status, statusSince } = member;
    // Nobody becomes Regular after they have left. Both may lie in the same year.
    const left = status === 'terminated' && statusSince ? spanOf(statusSince).last : today;
    // The last day that it can have been, so that nobody becomes Special Regular too early.
    const since = regularSince
      ? checkLaterDay('regularSince', [spanOf(regularSince).last], {
          ...{ member, today, object },
          rule: firstForm('permanent', birthDate),
          ...(left >= spanOf(regularSince).first && { until: left }),
        })
      : joinedOn.date;
    if (member.category === 'special_regular' && since) {
      object(
        regularSince ? 'regularSince' : 'joinedOn',
        objectionToRegularTime(daysBetween(since, today), today),
      );
    }
    for (const field of ['believerDeclared', 'bylawsAccepted'] as const) {
      if (member[field] === null) object(field, needed(field));
      else if (!member[field]) {
        object(field, refuse('membership.not_confirmed', 'A Regular Member has confirmed this'));
      }
    }
  }
  if (member.formerSchool && !member.transferLetter) {
    object('transferLetter', needed('transferLetter'));
  }
  if (member.transferLetter && !member.formerSchool) object('formerSchool', needed('formerSchool'));
  if (member.category === 'honorary' && !member.honoraryDecision) {
    object('honoraryDecision', needed('honoraryDecision'));
  }
}

function checkStatus(
  member: ExistingMember,
  birthDate: RecordedDate | null,
  today: IsoDate,
  object: Objecting,
): void {
  const { category, status, statusSince, statusUntil, terminationReason } = member;
  // It began with one of the Forms, if it can have.
  const formDays = [member.joinedOn, member.regularSince].flatMap((day) =>
    isActiveByForm(member) && day && statusSince && isWithin(day.date, statusSince)
      ? [day.date]
      : [],
  );
  const since =
    statusSince &&
    checkLaterDay(
      'statusSince',
      [...formDays, statusSince.date, spanOf(statusSince).last, spanOf(statusSince).first],
      {
        ...{ member, today, object },
        rule: (day) => {
          const { regularSince } = member;
          return status === 'terminated' && regularSince && day < regularSince.date
            ? categoryChangedLater()
            : undefined;
        },
      },
    );
  if (statusUntil && statusUntil < today) {
    object('statusUntil', refuse('membership.status_ended', 'Another Status has followed since'));
  }
  if (statusUntil) object('statusUntil', objectionToLateEnd(statusUntil, today));
  // A Child becomes a Candidate at 18 and keeps the Status. Everyone else begins on Probation.
  const mayHaveBeenChild = !birthDate || isMinor(birthDate, spanOf(member.joinedOn).first);
  if (
    category === 'candidate' &&
    !mayHaveBeenChild &&
    status !== 'probation' &&
    status !== 'terminated'
  ) {
    object(
      'status',
      refuse('membership.candidate_not_active', 'They stay on Probation until the Permanent Form'),
    );
  }
  const isFirstProbation =
    status === 'probation' &&
    (category === 'candidate' || (isRegular(member) && member.churchEducation));
  if (status === 'active' || isFirstProbation) return;

  // Any other Status comes from a decision, and needs what a decision would need today.
  const { error } = StatusDecision.safeParse({
    ...{ kind: 'status', status },
    ...(statusSince && { startsOn: since ?? today }),
    ...(statusUntil && { endsOn: statusUntil }),
    ...(member.statusReason && { reason: member.statusReason }),
    ...(member.statusDecision && { decisionReference: member.statusDecision }),
    ...(terminationReason && { terminationReasonId: terminationReason.id }),
  });
  for (const { path } of error?.issues ?? []) {
    const field = fieldOf[path[0] as keyof typeof fieldOf];
    object(field, needed(field));
  }
  if (!terminationReason) return;
  for (const reference of referencesFor(terminationReason.code)) {
    const field = fieldOf[reference];
    if (!member[field]) object(field, needed(field));
  }
}

const fieldOf = {
  startsOn: 'statusSince',
  endsOn: 'statusUntil',
  reason: 'statusReason',
  decisionReference: 'statusDecision',
  terminationReasonId: 'terminationReason',
  letterReference: 'terminationLetter',
} as const;

/** Chooses the day of something that followed joining. Undefined if there is none. */
function checkLaterDay(
  field: 'regularSince' | 'statusSince',
  days: IsoDate[],
  {
    member,
    today,
    object,
    rule = () => undefined,
    until = today,
  }: {
    member: ExistingMember;
    today: IsoDate;
    object: Objecting;
    rule?: Rule;
    until?: IsoDate;
  },
): IsoDate | undefined {
  const recorded = member[field]!;
  const { first } = spanOf(recorded);
  if (first > today) {
    object(field, refuse('membership.not_yet', 'It is to say what is so today'));
    return undefined;
  }
  // The rule for the days of all Forms and decisions, for a Membership of which nothing else is known.
  const { date } = member.joinedOn;
  const beginning = {
    ...{ id: 'joining', changeId: 'joining', startsOn: date, changedOn: date },
    ...{ endsOn: null, replacedBy: null },
  };
  const placed: Rule = (day) => {
    const { problem } = placeFor([beginning], day, today);
    return problem ? refusedDate(problem) : rule(day);
  };
  const { day, objection } = chosenDay(
    days,
    { from: first, until: until < today ? until : today },
    placed,
  );
  object(field, objection);
  if (objection) return undefined;
  member[field] = { ...recorded, date: day };
  return day;
}

/** The first of these days to which the rule does not object, or else the first and why it does. */
function chosenDay(
  days: IsoDate[],
  { from, until }: { from: IsoDate; until: IsoDate },
  rule: Rule,
): { day: IsoDate; objection: ApiError | undefined } {
  const possible = days.map((day) => (day > until ? until : day)).filter((day) => day >= from);
  const day = possible.find((candidate) => !rule(candidate)) ?? possible[0] ?? from;
  return { day, objection: rule(day) };
}

const isWithin = (day: IsoDate, recorded: RecordedDate): boolean => {
  const { first, last } = spanOf(recorded);
  return first <= day && day <= last;
};

const needed = (field: keyof ExistingMember) =>
  refuse('membership.detail_needed', `The Category or Status needs ${field}`);
const refuse = (code: `membership.${string}`, message: string) =>
  new ApiError(HttpStatus.BAD_REQUEST, code, message);
