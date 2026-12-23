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

/**
 * Registers a Learner through the API and gives their id. Anyone whom they or their new guardian
 * resemble is somebody else, so that a test may use the same names again.
 */
export async function register(officer: TestClient, person: object): Promise<string> {
  const { status, body } = await officer.post('/api/people', await answered(officer, person));
  if (status !== 201) throw new Error(`Not registered: ${status} ${JSON.stringify(body)}`);
  return body.id;
}

interface Draft {
  givenName?: string;
  fatherName?: string;
  grandfatherName?: string;
  personal?: { birthDate?: object };
  contact?: { phones: string[] };
  family?: { guardian?: { relative?: Relative } };
}
type Relative = { kind?: string; id?: string; phones?: string[] };

/** The person as they are sent after each possible duplicate was found to be somebody else. */
export async function answered(officer: TestClient, person: object): Promise<object> {
  const { givenName, fatherName, grandfatherName, personal, contact, family } = person as Draft;
  const relative = family?.guardian?.relative;
  const isNew = relative?.kind === 'new';
  const notDuplicateOf = await notDuplicates(officer, {
    as: 'learner',
    ...{ givenName, fatherName, grandfatherName },
    birthDate: personal?.birthDate,
    phones: contact?.phones ?? [],
    ...(isNew ? { guardianPhones: relative.phones ?? [] } : { guardianId: relative?.id }),
  });
  if (!isNew) return { ...person, notDuplicateOf };
  const guardian = {
    ...family!.guardian,
    isSomeoneElse: true,
    relative: {
      ...relative,
      notDuplicateOf: await notDuplicates(officer, { as: 'relative', ...relative }),
    },
  };
  return { ...person, notDuplicateOf, family: { ...family, guardian } };
}

/** Everyone whom this search finds, as the answer that they are somebody else. */
export async function notDuplicates(officer: TestClient, search: object): Promise<string[]> {
  const { status, body } = await officer.post('/api/duplicates/search', search);
  return status === 200 ? body.items.map(({ id }: { id: string }) => id) : [];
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
