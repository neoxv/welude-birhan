import type { MergeComparison } from '@wbssms/shared/merging';
import { MergeField } from '@wbssms/shared/merging';
import type { TestClient } from './client.ts';

/** How a Records Officer joins two records of one person. */

export const compare = (browser: TestClient, one: string, other: string) =>
  browser.get(`/api/duplicate-pairs/comparison?one=${one}&other=${other}`);

export async function comparisonOf(browser: TestClient, one: string, other: string) {
  const { status, body } = await compare(browser, one, other);
  if (status !== 200) throw new Error(`Not compared: ${status} ${JSON.stringify(body)}`);
  return body as Required<MergeComparison>;
}

export interface MergeAnswers {
  choices?: Partial<Record<MergeField, string>>;
  sectionOf?: string | null;
  primaryGuardianOf?: string | null;
  state?: string;
  reason?: string;
  ageConfirmed?: boolean;
}

/** Joins `merged` with `kept`, whose value is chosen for every field unless `answers` say more. */
export async function merge(
  officer: TestClient,
  { kept, merged }: { kept: string; merged: string },
  { choices = {}, ...answers }: MergeAnswers = {},
) {
  const state = answers.state ?? (await comparisonOf(officer, kept, merged)).state;
  return officer.post('/api/merges', {
    keptId: kept,
    mergedId: merged,
    ...{ sectionOf: kept, primaryGuardianOf: kept, reason: 'The same family book' },
    ...answers,
    state,
    choices: {
      ...Object.fromEntries(MergeField.options.map((field) => [field, kept])),
      ...choices,
    },
  });
}

/** The same, which must be possible. */
export async function join(...of: Parameters<typeof merge>): Promise<void> {
  const { status, body } = await merge(...of);
  if (status !== 200) throw new Error(`Not merged: ${status} ${JSON.stringify(body)}`);
}

export const pairsFor = async (browser: TestClient) =>
  (await browser.get('/api/duplicate-pairs')).body.items as {
    people: { id: string }[];
    needsHrHead: boolean;
  }[];

/** What an HR Head says about two records before they are joined. `rightId` is one of the two people. */
export const answer = async (
  browser: TestClient,
  one: string,
  other: string,
  said: { rightId?: string; state?: string } = {},
) =>
  browser.post('/api/duplicate-pairs/answer', {
    ...{ one, other, reason: 'By the minutes of the council' },
    state: (await comparisonOf(browser, one, other)).state,
    ...said,
  });

/** The same, which must be accepted. */
export async function answerFrom(...of: Parameters<typeof answer>): Promise<void> {
  const { status, body } = await answer(...of);
  if (status !== 204) throw new Error(`Not answered: ${status} ${JSON.stringify(body)}`);
}
