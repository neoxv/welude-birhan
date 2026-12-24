import type { TestClient } from './client.ts';

/** Puts right what is on record about a Membership. */
export const correct = (browser: TestClient, personId: string, correction: object) =>
  browser.post(`/api/people/${personId}/membership/corrections`, {
    reason: 'Compared with the paper',
    ...correction,
  });

/** Records corrections that must be accepted, one after the other. */
export async function corrected(head: TestClient, personId: string, ...corrections: object[]) {
  for (const correction of corrections) {
    const { status, body } = await correct(head, personId, correction);
    if (status !== 204) {
      throw new Error(`Not corrected: ${status} ${JSON.stringify([correction, body])}`);
    }
  }
}

/** The status and the code of the answer: `[204]`, or for example `[409, 'membership.…']`. */
export async function answerToCorrection(
  browser: TestClient,
  personId: string,
  correction: object,
): Promise<(number | string)[]> {
  const { status, body } = await correct(browser, personId, correction);
  return body?.code ? [status, body.code] : [status];
}

/** What would follow from a correction, which is not recorded. */
export const preview = async (browser: TestClient, personId: string, correction: object) => {
  const { status, body } = await browser.post(
    `/api/people/${personId}/membership/corrections/preview`,
    { reason: 'Compared with the paper', ...correction },
  );
  return status === 200 ? body : [status, body.code];
};

/** What can be corrected. */
export const correctable = async (browser: TestClient, personId: string) =>
  (await browser.get(`/api/people/${personId}/membership/corrections`)).body;

/** The corrections that the timeline shows, the latest first. */
export const correctionsOf = async (browser: TestClient, personId: string) =>
  (await browser.get(`/api/people/${personId}/timeline`)).body.corrections;
