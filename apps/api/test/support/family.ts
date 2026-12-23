import type { TestClient } from './client.ts';
import { register, SARA } from './people.ts';

/** The id of a relationship by its name in English, such as `Parent`. */
export async function relationship(browser: TestClient, name: string): Promise<string> {
  const { lists } = (await browser.get('/api/lists')).body;
  const found = lists.relationships.find((item: { name: string }) => item.name === name);
  if (!found) throw new Error(`There is no relationship ${name}`);
  return found.id;
}

/** The part of a new person that names their guardian: a new person, or the id of one on record. */
export const guardedBy = (guardian: string | typeof SARA) => ({
  family: {
    guardian: {
      relative:
        typeof guardian === 'string'
          ? { kind: 'existing', id: guardian }
          : { kind: 'new', ...guardian },
    },
  },
});

export const familyOf = async (browser: TestClient, id: string) =>
  (await browser.get(`/api/people/${id}/family`)).body;

/** Registers a child whose guardian is new, and gives the ids of both. */
export async function registerWithGuardian(
  officer: TestClient,
  child: object,
  guardian = SARA,
): Promise<{ child: string; guardian: string; tie: string }> {
  const id = await register(officer, { ...child, ...guardedBy(guardian) });
  const [relative] = (await familyOf(officer, id)).relatives;
  return { child: id, guardian: relative.personId, tie: relative.id };
}

/** Connects two people who are both on record. `name` is what the second is to the first. */
export async function tie(
  officer: TestClient,
  personId: string,
  name: string,
  relativeId: string,
  isPrimaryGuardian = false,
) {
  return officer.post(`/api/people/${personId}/family`, {
    relationshipId: await relationship(officer, name),
    relative: { kind: 'existing', id: relativeId },
    isPrimaryGuardian,
  });
}
