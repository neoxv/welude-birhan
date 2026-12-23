import type { TestClient } from './client.ts';
import { move, record, signInAsHrHead } from './decisions.ts';
import type { TestSystem } from './system.ts';

/** Only what registering a Learner needs. Born 1 Meskerem 2000, so 19 years old on 2026-12-20. */
export const YONAS = {
  givenName: 'Yonas',
  fatherName: 'Tesfaye',
  grandfatherName: 'Bekele',
  personal: { gender: 'male', birthDate: { date: '2007-09-12', precision: 'day' } },
  contact: { phones: ['0911 23 45 67'] },
};

/** An adult for the family of someone. Not registered by themselves. */
export const SARA = {
  givenName: 'Sara',
  fatherName: 'Girma',
  grandfatherName: 'Wolde',
  phones: ['0933 00 00 01'],
};

/** Ten years old on 2026-12-20, so with a guardian. */
export const HANA = {
  givenName: 'Hana',
  fatherName: 'Dawit',
  grandfatherName: 'Alemu',
  personal: { gender: 'female', birthDate: { date: '2016-10-01', precision: 'day' } },
  contact: { phones: ['0922 00 00 01'] },
  family: { guardian: { relative: { kind: 'new', ...SARA } } },
};

/** Registers a Learner through the API and gives their id. */
export async function register(officer: TestClient, person: object): Promise<string> {
  const { status, body } = await officer.post('/api/people', person);
  if (status !== 201) throw new Error(`Not registered: ${status} ${JSON.stringify(body)}`);
  return body.id;
}

/** `YONAS` or `HANA` with another birth date. */
export const bornOn = (person: typeof YONAS, date: string, precision = 'day') => ({
  ...person,
  personal: { ...person.personal, birthDate: { date, precision } },
});

/** Moves a person to another Section from a day on, as a new HR Head. */
export async function moveToSection(
  system: TestSystem,
  personId: string,
  sectionId: string,
  from: string,
): Promise<void> {
  await record(await signInAsHrHead(system), personId, move(sectionId, from));
}
