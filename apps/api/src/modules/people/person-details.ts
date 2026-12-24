import {
  ContactDetails,
  type NewPerson,
  type PersonProfile,
  type Relative,
  WorkDetails,
} from '@wbssms/shared/people';
import { changesBetween } from '../audit/index.ts';
import type { Lists } from '../settings/index.ts';
import type { person } from './tables.ts';

/** How the parts of a person's details, as they are sent, are stored in the columns of a row. */

type Row = typeof person.$inferSelect;
type Details = Required<Pick<PersonProfile, 'personal' | 'contact' | 'work'>>;
export type DetailColumns = Omit<Row, 'id' | 'learnerFrom' | 'registeredAt' | 'version'>;

export function columnsOf(
  details: Pick<NewPerson, 'givenName' | 'fatherName' | 'grandfatherName'> & Details,
): DetailColumns {
  const { givenName, fatherName, grandfatherName, personal, contact, work } = details;
  return {
    givenName,
    fatherName,
    grandfatherName,
    gender: personal.gender,
    birthDate: personal.birthDate?.date ?? null,
    birthDatePrecision: personal.birthDate?.precision ?? null,
    baptismalName: personal.baptismalName,
    placeOfBirth: personal.placeOfBirth,
    phones: [...new Set(contact.phones)],
    ...contact.address,
    emergencyName: contact.emergencyContact?.name ?? null,
    emergencyPhone: contact.emergencyContact?.phone ?? null,
    ...work,
    skillIds: [...new Set(work.skillIds)],
  };
}

/** Of a relative, only the names and phones are asked for. Whatever else there is, is left empty. */
export function columnsOfRelative(relative: Extract<Relative, { kind: 'new' }>): DetailColumns {
  const personal = { gender: null, birthDate: null, baptismalName: null, placeOfBirth: null };
  return columnsOf({
    ...relative,
    personal,
    contact: ContactDetails.parse({ phones: relative.phones }),
    work: WorkDetails.parse({}),
  });
}

/** What the log keeps: which details were given, without their values, for all are personal. */
export function changesOf(details: DetailColumns, before: DetailColumns | null = null) {
  const given = Object.fromEntries(
    Object.entries(details).filter(([, value]) => !Array.isArray(value) || value.length > 0),
  );
  const known =
    before &&
    Object.fromEntries(Object.keys(given).map((key) => [key, before[key as keyof DetailColumns]]));
  return changesBetween(known, given, { sensitive: 'all' });
}

export function detailsOf(row: Row): Details {
  const { subCity, woreda, kebele, houseNumber, landmark } = row;
  const { educationLevelId, fieldOfStudy, occupationId, employmentId, skillIds } = row;
  return {
    personal: {
      gender: row.gender,
      birthDate: birthDateOf(row),
      baptismalName: row.baptismalName,
      placeOfBirth: row.placeOfBirth,
    },
    contact: {
      phones: row.phones,
      address: { subCity, woreda, kebele, houseNumber, landmark },
      emergencyContact:
        row.emergencyName && row.emergencyPhone
          ? { name: row.emergencyName, phone: row.emergencyPhone }
          : null,
    },
    work: { educationLevelId, fieldOfStudy, occupationId, employmentId, skillIds },
  };
}

export const birthDateOf = ({
  birthDate,
  birthDatePrecision,
}: Pick<Row, 'birthDate' | 'birthDatePrecision'>) =>
  birthDate && birthDatePrecision ? { date: birthDate, precision: birthDatePrecision } : null;

/**
 * What is on record of someone, and where nothing is, what was typed. Details that make sense only
 * together, such as the parts of an address, are taken together.
 */
export function completed(onRecord: DetailColumns, typed: DetailColumns): DetailColumns {
  const together: (keyof DetailColumns)[][] = [
    ['givenName', 'fatherName', 'grandfatherName'],
    ['birthDate', 'birthDatePrecision'],
    ['subCity', 'woreda', 'kebele', 'houseNumber', 'landmark'],
    ['emergencyName', 'emergencyPhone'],
  ];
  const result = { ...typed };
  for (const field of Object.keys(typed) as (keyof DetailColumns)[]) {
    const group = together.find((fields) => fields.includes(field)) ?? [field];
    if (group.some((one) => onRecord[one] !== null)) {
      Object.assign(result, { [field]: onRecord[field] });
    }
  }
  return {
    ...result,
    phones: [...new Set([...onRecord.phones, ...typed.phones])],
    skillIds: [...new Set([...onRecord.skillIds, ...typed.skillIds])],
  };
}

/**
 * Refuses the request if the lists do not offer one of the chosen items. The person may keep one that
 * is retired since: say with `before` what they had.
 */
export async function requireOfferedItems(
  lists: Lists,
  work: WorkDetails,
  before?: WorkDetails,
): Promise<void> {
  const { educationLevelId, occupationId, employmentId, skillIds } = work;
  if (educationLevelId)
    await lists.require('education_levels', educationLevelId, before?.educationLevelId);
  if (occupationId) await lists.require('occupations', occupationId, before?.occupationId);
  if (employmentId) await lists.require('employment', employmentId, before?.employmentId);
  for (const id of skillIds)
    await lists.require(
      'skills',
      id,
      before?.skillIds.find((had) => had === id),
    );
}
