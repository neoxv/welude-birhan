import type { NewPerson, PersonProfile, WorkDetails } from '@wbssms/shared/people';
import type { Lists } from '../settings/index.ts';
import type { person } from './tables.ts';

/** How the parts of a person's details, as they are sent, are stored in the columns of a row. */

type Row = typeof person.$inferSelect;
type Details = Required<Pick<PersonProfile, 'personal' | 'contact' | 'work'>>;
export type DetailColumns = Omit<Row, 'id' | 'learnerFrom' | 'registeredAt'>;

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

/** Refuses the request if the lists do not offer one of the chosen items. */
export async function requireOfferedItems(lists: Lists, work: WorkDetails): Promise<void> {
  const { educationLevelId, occupationId, employmentId, skillIds } = work;
  if (educationLevelId) await lists.require('education_levels', educationLevelId);
  if (occupationId) await lists.require('occupations', occupationId);
  if (employmentId) await lists.require('employment', employmentId);
  for (const id of skillIds) await lists.require('skills', id);
}
