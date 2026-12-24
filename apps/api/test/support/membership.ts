import type { TestClient } from './client.ts';
import { answered, named, register } from './people.ts';
import { queryAsOwner } from './postgres.ts';
import type { TestSystem } from './system.ts';

/** Forms that have everything they need. */
export const CHILD_FORM = { type: 'child' };
export const FIRST_SEMESTER = {
  type: 'temporary',
  basis: 'first_semester',
  completionVerified: true,
};
export const TRANSFER = {
  type: 'temporary',
  basis: 'transfer',
  formerSchool: 'Example Sunday School, Adama',
  letterReference: 'AD/17/2019',
};
export const PERMANENT_FORM = {
  type: 'permanent',
  completionVerified: true,
  believerDeclared: true,
  bylawsAccepted: true,
};
export const CLERGY_FORM = {
  ...PERMANENT_FORM,
  clergy: { churchEducation: 'Certificate 12 of the example monastery' },
};
export const HONORARY_FORM = { type: 'honorary', decisionReference: 'MC/12/2019' };

/** Files a Form for someone on record. */
export const file = (officer: TestClient, personId: string, form: object) =>
  officer.post(`/api/people/${personId}/forms`, form);

/** Files a Form that must be accepted, and gives the Member Number. */
export async function fileForm(officer: TestClient, personId: string, form: object) {
  const { status, body } = await file(officer, personId, form);
  if (status !== 201) throw new Error(`Not filed: ${status} ${JSON.stringify(body)}`);
  return body.memberNumber as string;
}

/** Registers a newcomer who files a Form at once. */
export async function registerMember(officer: TestClient, person: object, form: object) {
  const { status, body } = await officer.post('/api/members', {
    ...(await answered(officer, person)),
    form,
  });
  if (status !== 201) throw new Error(`Not registered: ${status} ${JSON.stringify(body)}`);
  return body as { id: string; memberNumber: string };
}

/** Files a Form from a day in the past, as an import does. Needs a system with `ExampleImportModule`. */
export async function importMember(
  officer: TestClient,
  personId: string,
  joinedOn: string,
  form: object,
): Promise<void> {
  const { status, body } = await officer.post('/api/example-import', {
    rows: [{ personId, joinedOn, form }],
  });
  if (status !== 201) throw new Error(`Not imported: ${status} ${JSON.stringify(body)}`);
}

/** A Regular Member with this name. Gives their id. */
export const memberNamed = async (officer: TestClient, givenName: string) =>
  (await registerMember(officer, named(givenName), PERMANENT_FORM)).id;

/** Someone new who joined with this Form on a day in the past. Gives their id. */
export async function registerAsMemberSince(
  officer: TestClient,
  person: object,
  joinedOn: string,
  form: object,
): Promise<string> {
  const personId = await register(officer, person);
  await importMember(officer, personId, joinedOn, form);
  return personId;
}

/** What the profile says at first sight. */
export async function standingOf(browser: TestClient, personId: string) {
  const { memberNumber, category, status, isLearner } = (
    await browser.get(`/api/people/${personId}`)
  ).body;
  return { memberNumber, category, status, isLearner };
}

/** The Membership as its tab in the profile shows it. */
export const membershipOf = async (browser: TestClient, personId: string) =>
  (await browser.get(`/api/people/${personId}/membership`)).body;

/**
 * Gives a Member a Category or Status that no rule allows them, or that would take years, for tests
 * of what others make of it. Otherwise record a decision, as in `support/decisions.ts`.
 */
const setPeriod =
  (kind: 'category' | 'status') =>
  async (system: TestSystem, personId: string, value: string, from: string): Promise<void> => {
    await queryAsOwner(
      system.database,
      `UPDATE membership.${kind}_period SET ends_on = greatest(date '${from}', starts_on) - 1
         FROM membership.membership m
         WHERE m.id = membership_id AND m.person_id = '${personId}'
           AND (ends_on IS NULL OR ends_on >= '${from}');
       INSERT INTO membership.${kind}_period (id, membership_id, ${kind}, starts_on)
         SELECT gen_random_uuid(), id, '${value}', '${from}'
         FROM membership.membership WHERE person_id = '${personId}'`,
    );
  };
export const setCategory = setPeriod('category');
export const setStatus = setPeriod('status');
