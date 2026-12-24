import type { TestClient } from './client.ts';

/** The paths of the follow-up lists, and the role that acts on each. */
export const FOLLOW_UP_LISTS = {
  'turned-18': 'records_officer',
  'birth-dates': 'records_officer',
  probations: 'hr_officer',
  sections: 'hr_head',
} as const;
export type FollowUpList = keyof typeof FOLLOW_UP_LISTS;

/** The first page of a follow-up list, which the user must be allowed to read. */
export async function followUp(browser: TestClient, list: FollowUpList) {
  const { status, body } = await browser.get(`/api/follow-up/${list}`);
  if (status !== 200) throw new Error(`Not shown: ${status} ${JSON.stringify(body)}`);
  return body;
}

/** Who is on a follow-up list, by id and in order. */
export const listed = async (browser: TestClient, list: FollowUpList): Promise<string[]> =>
  (await followUp(browser, list)).items.map(({ id }: { id: string }) => id);

/** An officer finds that a Child with an approximate birth date is 18. */
export const confirm18 = (officer: TestClient, personId: string) =>
  officer.post(`/api/people/${personId}/coming-of-age`);
