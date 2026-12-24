import { type IsoDate, monthsAfter, type RecordedDate } from '@wbssms/shared/calendar';
import { Explanation } from '@wbssms/shared/decisions';
import type { ImportColumn, ImportDate } from '@wbssms/shared/import';
import { Reference } from '@wbssms/shared/membership';
import { type Names, NewPerson, PersonName, PhoneNumber } from '@wbssms/shared/people';
import { EnglishText } from '@wbssms/shared/text';
import type { ExistingMember } from '../membership/index.ts';
import { Cells } from './cells.ts';
import type { Offers } from './offers.ts';
import type { PeopleRow } from './people-sheet.ts';

/**
 * What a row says. The person can always be checked by the rules of the register: where a detail is
 * wrong or missing, `person` has one that no rule objects to, and `cells` knows about the problem.
 */
export interface ReadRow {
  cells: Cells;
  person: NewPerson;
  /** Undefined if they are wrong. Without names, nobody can be compared with others. */
  names: Names | undefined;
  /** Undefined if it is wrong. */
  birthDate: RecordedDate | undefined;
  /** Undefined for a Learner, and if too little is right to say anything. */
  member: ExistingMember | undefined;
}

/** Which columns go with which Categories and Statuses. The others can be filled in for everyone. */
const onlyForCategories: Partial<Record<ImportColumn, readonly string[]>> = {
  completionVerified: ['candidate', 'regular', 'special_regular'],
  regularSince: ['regular', 'special_regular'],
  believerDeclared: ['regular', 'special_regular'],
  bylawsAccepted: ['regular', 'special_regular'],
  churchEducation: ['regular', 'special_regular'],
  formerSchool: ['candidate', 'regular', 'special_regular'],
  transferLetter: ['candidate', 'regular', 'special_regular'],
  honoraryDecision: ['honorary'],
};
const onlyForStatuses: Partial<Record<ImportColumn, readonly string[]>> = {
  statusUntil: ['probation', 'on_leave', 'suspended'],
  terminationReason: ['terminated'],
  terminationLetter: ['terminated'],
};
const onlyForMembers: ImportColumn[] = [
  'yearJoined',
  'oldPaperId',
  'status',
  'statusSince',
  'statusReason',
  'statusDecision',
  ...(Object.keys({ ...onlyForCategories, ...onlyForStatuses }) as ImportColumn[]),
];

export function readRow(row: PeopleRow, offers: Offers, today: IsoDate): ReadRow {
  const cells = new Cells(row.cells, today);
  const names = readNames(cells, ['givenName', 'fatherName', 'grandfatherName']);
  cells.require('givenName', 'fatherName', 'grandfatherName', 'gender');
  const birthDate = readBirth(cells);
  const phones = readPhones(cells, 'phone', 'otherPhone');
  const person: NewPerson = NewPerson.parse({
    ...(names ?? SOMEONE),
    sectionId: cells.choice('section', offers.section)?.id,
    personal: {
      gender: cells.choice('gender', offers.gender) ?? 'female',
      birthDate: birthDate ?? AN_ADULT,
      baptismalName: cells.text('baptismalName', PersonName, 'name_wrong'),
      placeOfBirth: cells.text('placeOfBirth', EnglishText, 'text_wrong'),
    },
    contact: {
      phones,
      address: {
        subCity: cells.text('subCity', EnglishText, 'text_wrong'),
        woreda: cells.text('woreda', EnglishText, 'text_wrong'),
        kebele: cells.text('kebele', EnglishText, 'text_wrong'),
        houseNumber: cells.text('houseNumber', EnglishText, 'text_wrong'),
        landmark: cells.text('landmark', EnglishText, 'text_wrong'),
      },
      emergencyContact: readEmergencyContact(cells),
    },
    work: {
      educationLevelId: cells.choice('educationLevel', offers.educationLevel)?.id,
      fieldOfStudy: cells.text('fieldOfStudy', EnglishText, 'text_wrong'),
      occupationId: cells.choice('occupation', offers.occupation)?.id,
      employmentId: cells.choice('employment', offers.employment)?.id,
      skillIds: cells.choices('skills', offers.skills).map(({ id }) => id),
    },
    family: readFamily(cells, offers),
  });
  return { cells, person, names, birthDate, member: readMember(cells, offers, today) };
}

/** Stand-ins for what is wrong, to which no rule objects. A row that has them never leaves here. */
const SOMEONE: Names = { givenName: 'X', fatherName: 'X', grandfatherName: 'X' };
const AN_ADULT: RecordedDate = { date: '1980-01-01', precision: 'day' };
const A_PHONE = '+251911000000';

type NameColumns = [given: ImportColumn, father: ImportColumn, grandfather: ImportColumn];

function readNames(cells: Cells, columns: NameColumns): Names | undefined {
  const [givenName, fatherName, grandfatherName] = columns.map((column) =>
    cells.text(column, PersonName, 'name_wrong'),
  );
  return givenName && fatherName && grandfatherName
    ? { givenName, fatherName, grandfatherName }
    : undefined;
}

function readBirth(cells: Cells): RecordedDate | undefined {
  if (cells.has('birthDate') && cells.has('estimatedAge')) {
    cells.refuse('estimatedAge', 'date_and_age');
    return undefined;
  }
  if (!cells.has('birthDate') && !cells.has('estimatedAge')) cells.refuse('birthDate', 'missing');
  return cells.date('birthDate') ?? cells.age('estimatedAge');
}

function readPhones(cells: Cells, ...columns: ImportColumn[]): string[] {
  return columns
    .filter((column) => cells.has(column))
    .map((column) => cells.text(column, PhoneNumber, 'phone_wrong') ?? A_PHONE);
}

function readEmergencyContact(cells: Cells) {
  if (!cells.has('emergencyName') && !cells.has('emergencyPhone')) return null;
  cells.require('emergencyName', 'emergencyPhone');
  return {
    name: cells.text('emergencyName', PersonName, 'name_wrong') ?? SOMEONE.givenName,
    phone: cells.text('emergencyPhone', PhoneNumber, 'phone_wrong') ?? A_PHONE,
  };
}

function readFamily(cells: Cells, offers: Offers) {
  const nameColumns: NameColumns = [
    'guardianGivenName',
    'guardianFatherName',
    'guardianGrandfatherName',
  ];
  const guardianColumns: ImportColumn[] = [...nameColumns, 'guardianPhone', 'guardianRelationship'];
  const hasGuardian = guardianColumns.some((column) => cells.has(column));
  if (hasGuardian) cells.require(...nameColumns);
  const hasConsent = cells.has('consentMethod') || cells.has('consentDate');
  if (hasConsent) cells.require('consentMethod', 'consentDate');
  const method = cells.choice('consentMethod', offers.consentMethod);
  const givenOn = cells.fullDate('consentDate');
  return {
    guardian: hasGuardian
      ? {
          relationshipId: cells.choice('guardianRelationship', offers.guardianRelationship)?.id,
          relative: {
            kind: 'new',
            ...(readNames(cells, nameColumns) ?? SOMEONE),
            phones: readPhones(cells, 'guardianPhone'),
          },
        }
      : null,
    consent: hasConsent ? { method: method ?? 'written', givenOn: givenOn ?? '1980-01-01' } : null,
  };
}

function readMember(cells: Cells, offers: Offers, today: IsoDate): ExistingMember | undefined {
  const category = cells.choice('category', offers.category);
  const status = cells.choice('status', offers.status);
  const typed = {
    joinedOn: cells.date('yearJoined'),
    oldPaperId: cells.text('oldPaperId', Reference, 'reference_wrong') ?? null,
    completionVerified: cells.confirmed('completionVerified') ?? false,
    regularSince: cells.date('regularSince') ?? null,
    believerDeclared: cells.confirmed('believerDeclared') ?? null,
    bylawsAccepted: cells.confirmed('bylawsAccepted') ?? null,
    churchEducation: cells.text('churchEducation', Reference, 'reference_wrong') ?? null,
    formerSchool: cells.text('formerSchool', EnglishText, 'text_wrong') ?? null,
    transferLetter: cells.text('transferLetter', Reference, 'reference_wrong') ?? null,
    honoraryDecision: cells.text('honoraryDecision', Reference, 'reference_wrong') ?? null,
    statusSince: cells.date('statusSince') ?? null,
    statusUntil: cells.fullDate('statusUntil') ?? null,
    statusReason: cells.text('statusReason', Explanation, 'reason_wrong') ?? null,
    statusDecision: cells.text('statusDecision', Reference, 'reference_wrong') ?? null,
    terminationReason: cells.choice('terminationReason', offers.terminationReason) ?? null,
    terminationLetter: cells.text('terminationLetter', Reference, 'reference_wrong') ?? null,
  };
  if (!cells.has('category')) {
    for (const column of onlyForMembers) {
      if (cells.has(column) && !cells.hasProblem(column)) cells.refuse(column, 'only_for_members');
    }
    return undefined;
  }
  cells.require('yearJoined');
  if (cells.gregorianDate('statusUntil', latestFor('statusUntil', today))) {
    if (!cells.hasProblem('statusUntil')) cells.refuse('statusUntil', 'gregorian_date');
  }
  const { joinedOn } = typed;
  if (!category || !joinedOn || cells.hasProblem('status')) return undefined;
  const present = status ?? (category === 'candidate' ? 'probation' : 'active');
  refuseOthers(cells, onlyForCategories, category, 'not_for_category');
  refuseOthers(cells, onlyForStatuses, present, 'not_for_status');
  return { ...typed, category, joinedOn, status: present };
}

const DATES = [
  'birthDate',
  'estimatedAge',
  'consentDate',
  'yearJoined',
  'regularSince',
  'statusSince',
  'statusUntil',
] as const satisfies ImportColumn[];

/** A Status can end some years from now. Everything else has happened. */
const latestFor = (column: ImportColumn, today: IsoDate): IsoDate =>
  column === 'statusUntil' ? monthsAfter(today, 5 * 12) : today;

/** The dates in a row as `readRow` understood them on that day, right or wrong. */
export function datesIn(row: PeopleRow['cells'], day: IsoDate): ImportDate[] {
  const cells = new Cells(row, day);
  return DATES.flatMap((column) => {
    const isAge = column === 'estimatedAge';
    const date = (isAge ? cells.age(column) : cells.date(column)) ?? null;
    const asGregorian = isAge
      ? null
      : (cells.gregorianDate(column, latestFor(column, day)) ?? null);
    const isReadable = date || asGregorian || !cells.hasReason(column, 'date_wrong');
    return cells.typed(column) !== undefined && isReadable ? [{ column, date, asGregorian }] : [];
  });
}

function refuseOthers(
  cells: Cells,
  columns: Partial<Record<ImportColumn, readonly string[]>>,
  value: string,
  reason: 'not_for_category' | 'not_for_status',
): void {
  for (const [name, values] of Object.entries(columns)) {
    const column = name as ImportColumn;
    if (cells.has(column) && !cells.hasProblem(column) && !values.includes(value)) {
      cells.refuse(column, reason);
    }
  }
}
