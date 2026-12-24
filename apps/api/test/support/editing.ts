import type { TestClient, TestResponse } from './client.ts';

type Save = (changes: object, reason?: string | null) => Promise<TestResponse>;

/** Reads the record as a form does when it opens, and gives what saves changes to that state of it. */
async function open(browser: TestClient, path: string): Promise<Save> {
  const { status, body } = await browser.get(path);
  if (status !== 200) throw new Error(`Not read: ${status} ${JSON.stringify(body)}`);
  return (changes, reason = 'It was written down wrongly') =>
    browser.patch(path, { version: body.version, reason, changes });
}

export const openDetails = (browser: TestClient, id: string) =>
  open(browser, `/api/people/${id}/details`);
export const openSpiritual = (browser: TestClient, id: string) =>
  open(browser, `/api/people/${id}/spiritual-details`);

/** Opens the details and saves changes at once. */
export const edit = async (browser: TestClient, id: string, ...change: Parameters<Save>) =>
  (await openDetails(browser, id))(...change);
export const editSpiritual = async (browser: TestClient, id: string, ...change: Parameters<Save>) =>
  (await openSpiritual(browser, id))(...change);

/** Corrects a birth date and confirms it, whether or not it fits the Category. */
export async function correctBirth(
  officer: TestClient,
  id: string,
  date: string,
  precision = 'day',
): Promise<void> {
  const path = `/api/people/${id}/details`;
  const { version } = (await officer.get(path)).body;
  const { status, body } = await officer.patch(path, {
    ...{ version, reason: 'The paper says so', ageConfirmed: true },
    changes: { birthDate: { date, precision } },
  });
  if (status !== 204) throw new Error(`Not corrected: ${status} ${JSON.stringify(body)}`);
}

export const historyOf = async (browser: TestClient, id: string) =>
  (await browser.get(`/api/people/${id}/history`)).body.items;

export const spiritualHistoryOf = async (browser: TestClient, id: string) =>
  (await browser.get(`/api/people/${id}/spiritual-details/history`)).body.items;

/** The id of an item in one of the lists, by its name in English. */
export async function item(browser: TestClient, list: string, name: string): Promise<string> {
  const { lists } = (await browser.get('/api/lists')).body;
  const found = lists[list].find((candidate: { name: string }) => candidate.name === name);
  if (!found) throw new Error(`The list ${list} has no ${name}`);
  return found.id;
}
