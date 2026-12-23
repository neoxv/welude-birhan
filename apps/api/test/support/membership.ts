import type { TestClient } from './client.ts';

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
  const { status, body } = await officer.post('/api/members', { ...person, form });
  if (status !== 201) throw new Error(`Not registered: ${status} ${JSON.stringify(body)}`);
  return body as { id: string; memberNumber: string };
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
