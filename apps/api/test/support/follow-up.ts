import type { Role } from '@wbssms/shared/identity';
import type { TestClient } from './client.ts';

/** The paths of the follow-up lists, and the roles that act on each. */
export const FOLLOW_UP_LISTS = {
  'turned-18': ['records_officer'],
  'birth-dates': ['records_officer'],
  ages: ['records_officer', 'hr_officer'],
  guardians: ['records_officer', 'hr_officer'],
  probations: ['hr_officer'],
  sections: ['hr_head'],
  'old-dates': ['hr_head'],
} as const satisfies Record<string, readonly Role[]>;
export type FollowUpList = keyof typeof FOLLOW_UP_LISTS;

/** Each list with each role that acts on it. */
export const LISTS_BY_ROLE = Object.entries(FOLLOW_UP_LISTS).flatMap(([list, roles]) =>
  roles.map((role) => ({ list: list as FollowUpList, role })),
);

/** The first page of a follow-up list, which the user must be allowed to read. */
export async function followUp(browser: TestClient, list: FollowUpList) {
  const { status, body } = await browser.get(`/api/follow-up/${list}`);
  if (status !== 200) throw new Error(`Not shown: ${status} ${JSON.stringify(body)}`);
  return body;
}

/** Who is on a follow-up list, by id and in order. */
export const listed = async (browser: TestClient, list: FollowUpList): Promise<string[]> =>
  (await followUp(browser, list)).items.map(({ id }: { id: string }) => id);

/** An HR Head has compared an old date with the paper. */
export const checkOldDate = (head: TestClient, formId: string) =>
  head.post(`/api/follow-up/old-dates/${formId}/check`);

/** An officer finds that a Child with an approximate birth date is 18. */
export const confirm18 = (officer: TestClient, personId: string) =>
  officer.post(`/api/people/${personId}/coming-of-age`);
