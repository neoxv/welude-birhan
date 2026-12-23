import type { TestClient } from './client.ts';
import { queryAsOwner } from './postgres.ts';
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

/**
 * Moves a person to another Section from a day on. The register has no route for this until HR Heads
 * can record decisions (#15), which should then replace this.
 */
export async function moveToSection(
  system: TestSystem,
  personId: string,
  sectionId: string,
  from: string,
): Promise<void> {
  await queryAsOwner(
    system.database,
    `UPDATE people.section_period SET ends_on = date '${from}' - 1
       WHERE person_id = '${personId}' AND ends_on IS NULL;
     INSERT INTO people.section_period (id, person_id, section_id, starts_on)
       VALUES (gen_random_uuid(), '${personId}', '${sectionId}', '${from}')`,
  );
}
