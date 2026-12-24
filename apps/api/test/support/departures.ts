import type { TestClient } from './client.ts';

/** How an HR Officer records that a Learner has left the school or died, and what came of it. */

const post = async (browser: TestClient, path: string, sent: object) => {
  const { status, body } = await browser.post(path, sent);
  return body?.code ? [status, body.code] : [status];
};

/** Gives `[204]`, or for example `[409, 'people.not_a_learner']`, as do the others. */
export const depart = (
  browser: TestClient,
  personId: string,
  startsOn: string,
  kind: 'left' | 'died' = 'left',
) =>
  post(browser, `/api/people/${personId}/departures`, {
    ...{ kind, startsOn, reason: 'Told us at the gate' },
  });

export const comeBack = (browser: TestClient, personId: string, startsOn: string) =>
  post(browser, `/api/people/${personId}/departures/return`, {
    ...{ startsOn, reason: 'Is here again' },
  });

/** Says that the last departure was recorded by mistake. */
export const takeBack = (browser: TestClient, personId: string) =>
  post(browser, `/api/people/${personId}/departures/taking-back`, {
    reason: 'It was somebody else',
  });

/** Those on the timeline, the latest first. */
export const departuresOf = async (browser: TestClient, personId: string) =>
  (await browser.get(`/api/people/${personId}/timeline`)).body.departures;
