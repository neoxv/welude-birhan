import { type RecordedDate, spanOf } from '@wbssms/shared/calendar';
import type { ImportColumn, ImportNotice, ImportProblem } from '@wbssms/shared/import';
import { paperIdKey } from '@wbssms/shared/membership';
import type { NewFamily } from '@wbssms/shared/people';
import type { ExistingMember } from '../membership/index.ts';
import type { NewRelative, PersonOnRecord } from '../people/index.ts';
import type { RowToCommit } from './commit-plan.ts';
import { type Identities, party } from './identities.ts';

/** What several rows of one person come to. */

/**
 * Where rows of one person say different things about their Membership, by row. Nobody can tell which
 * of them is right, so none of these rows can enter. A row that says nothing about it agrees.
 */
export function disagreements(rows: readonly RowToCommit[]): Map<RowToCommit, ImportProblem[]> {
  const members = rows.flatMap((row) => (row.record.member ? [[row, row.record.member]] : [])) as [
    RowToCommit,
    ExistingMember,
  ][];
  const found = new Map<RowToCommit, ImportProblem[]>();
  for (const [row, member] of members) {
    const columns = standing.filter(([, isSame]) =>
      members.some(([, other]) => !isSame(member, other)),
    );
    if (columns.length === 0) continue;
    found.set(
      row,
      columns.map(([column]) => ({ column, code: 'import.rows_disagree' })),
    );
  }
  return found;
}

type Compare = (one: ExistingMember, other: ExistingMember) => boolean;
const equal =
  (valueOf: (member: ExistingMember) => string | null | undefined): Compare =>
  (one, other) =>
    (valueOf(one) ?? null) === (valueOf(other) ?? null);
/** One row may know the day and the other only the year. */
const sameTime =
  (dateOf: (member: ExistingMember) => RecordedDate | null): Compare =>
  (one, other) => {
    const [date, otherDate] = [dateOf(one), dateOf(other)];
    if (!date || !otherDate) return date === otherDate;
    const [span, otherSpan] = [spanOf(date), spanOf(otherDate)];
    return span.first <= otherSpan.last && otherSpan.first <= span.last;
  };

const standing: [ImportColumn, Compare][] = [
  ['category', equal(({ category }) => category)],
  ['yearJoined', sameTime(({ joinedOn }) => joinedOn)],
  [
    'oldPaperId',
    // Only one of the rows may tell it.
    ({ oldPaperId: one }, { oldPaperId: other }) =>
      !one || !other || paperIdKey(one) === paperIdKey(other),
  ],
  [
    'regularSince',
    // Whoever has no day was Regular from the beginning.
    (one, other) =>
      (!one.regularSince && !other.regularSince) ||
      sameTime(({ regularSince, joinedOn }) => regularSince ?? joinedOn)(one, other),
  ],
  ['status', equal(({ status }) => status)],
  ['statusSince', sameTime(({ statusSince }) => statusSince)],
  ['statusUntil', equal(({ statusUntil }) => statusUntil)],
  ['terminationReason', equal(({ terminationReason }) => terminationReason?.id)],
];

/**
 * Whether a Membership in a row says something that is not in the one that was recorded, though they
 * do not contradict each other. Then an officer has to know, or it would be lost.
 */
export function tellsMore(member: ExistingMember, recorded: ExistingMember): boolean {
  const { joinedOn, regularSince, statusSince, oldPaperId, terminationReason, ...rest } = member;
  const isKnown = (date: RecordedDate | null, known: RecordedDate | null) => {
    if (!date || !known) return !date;
    const [span, knownSpan] = [spanOf(date), spanOf(known)];
    return span.first <= knownSpan.first && knownSpan.last <= span.last;
  };
  return !(
    isKnown(joinedOn, recorded.joinedOn) &&
    isKnown(regularSince, recorded.regularSince ?? recorded.joinedOn) &&
    isKnown(statusSince, recorded.statusSince) &&
    (!oldPaperId || paperIdKey(oldPaperId) === paperIdKey(recorded.oldPaperId ?? '')) &&
    (!terminationReason || terminationReason.id === recorded.terminationReason?.id) &&
    (Object.keys(rest) as (keyof typeof rest)[]).every(
      (field) => !rest[field] || rest[field] === recorded[field],
    )
  );
}

/** The guardian and the consent of a person, and the rows that tell them. */
export interface FamilyInRows {
  family: NewFamily;
  /** The first row that names a guardian, or else the first one. */
  guardianRow: RowToCommit;
  consentRow: RowToCommit;
  /** All rows that name this guardian. */
  naming: ReadonlySet<RowToCommit>;
  /** What was not taken over from a row: it has another guardian, or another consent. */
  notTaken: ReadonlyMap<RowToCommit, ImportNotice[]>;
}

/** Takes the guardian from the first row that names one, and the consent if that guardian gave it. */
export function familyIn(rows: readonly RowToCommit[], identities: Identities): FamilyInRows {
  const guardianRow = rows.find((row) => relativeIn(row)) ?? rows[0]!;
  const guardianOf = ({ id }: RowToCommit) => identities.groupOf(party('guardian', id));
  const naming = rows.filter(
    (row) => relativeIn(row) && guardianOf(row) === guardianOf(guardianRow),
  );
  const consentOf = ({ record }: RowToCommit) => record.person.family.consent;
  const consentRow = naming.find((row) => consentOf(row)) ?? guardianRow;
  const { guardian } = guardianRow.record.person.family;
  const consent = consentOf(consentRow);
  const notTakenFrom = (row: RowToCommit): ImportNotice[] => {
    if (!relativeIn(row)) return [];
    const isNaming = naming.includes(row);
    const own = consentOf(row);
    const isSameConsent = own?.method === consent?.method && own?.givenOn === consent?.givenOn;
    return [
      ...(isNaming ? [] : ['guardian_not_taken' as const]),
      ...(!own || (isNaming && isSameConsent) ? [] : ['consent_not_taken' as const]),
    ];
  };
  return {
    family: { guardian, consent },
    ...{ guardianRow, consentRow },
    naming: new Set(naming),
    notTaken: new Map(rows.map((row) => [row, notTakenFrom(row)])),
  };
}

/** The same for a row of somebody who was registered before: nothing about their family changes. */
export function familyNotTaken(
  row: RowToCommit,
  { relatives, consents }: PersonOnRecord,
  identities: Identities,
): ImportNotice[] {
  if (!relativeIn(row)) return [];
  const guardianId = identities.onRecord(party('guardian', row.id));
  const relation = guardianId && relatives.get(guardianId);
  const isGuardian = relation === 'primary_guardian' || relation === 'guardian';
  const { consent } = row.record.person.family;
  const isGiven = consents.some(
    ({ givenBy, method, givenOn }) =>
      givenBy === guardianId && method === consent?.method && givenOn === consent.givenOn,
  );
  return [
    ...(isGuardian ? [] : ['guardian_not_taken' as const]),
    ...(!consent || isGiven ? [] : ['consent_not_taken' as const]),
  ];
}

export const relativeIn = ({ record }: RowToCommit): NewRelative | undefined => {
  const relative = record.person.family.guardian?.relative;
  return relative?.kind === 'new' ? relative : undefined;
};
