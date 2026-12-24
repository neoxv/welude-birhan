import type { TestClient } from './client.ts';
import { bornOn, register, YONAS } from './people.ts';
import type { TestSystem } from './system.ts';
import { createUser, type GrantDetails, signInWith } from './users.ts';

/** Says who a user is. */
export async function linkAccount(
  system: TestSystem,
  accountId: string,
  personId: string | null,
): Promise<void> {
  const administrator = await system.signInAsAdministrator();
  const { status, body } = await administrator.put(`/api/users/${accountId}/person`, { personId });
  if (status !== 200) throw new Error(`Not linked: ${status} ${JSON.stringify(body)}`);
}

/**
 * A new user with this role whose account is linked to someone on record. If `isStill` is false, the
 * link has been taken away again.
 */
export async function signInAsPerson(
  system: TestSystem,
  personId: string,
  grant: GrantDetails,
  isStill = true,
): Promise<TestClient> {
  const username = `person-${crypto.randomUUID().slice(0, 8)}`;
  const { id, credentials } = await createUser(await system.signInAsAdministrator(), username, [
    grant,
  ]);
  await linkAccount(system, id, personId);
  if (!isStill) await linkAccount(system, id, null);
  return system.signIn(credentials);
}

/**
 * An HR Head who may record decisions: someone in the register, in the Adults Section, whose account
 * is linked to them.
 */
export async function signInAsHrHead(system: TestSystem, sectionId?: string): Promise<TestClient> {
  const officer = await signInWith(system, { role: 'records_officer' });
  const personId = await register(officer, {
    ...bornOn(YONAS, '1980-01-01'),
    givenName: 'Tigist',
  });
  return signInAsPerson(system, personId, { role: 'hr_head', ...(sectionId && { sectionId }) });
}

/** Decisions that have everything they need, with effect from a day. */
export const leave = (startsOn: string, endsOn: string | null = null) => ({
  ...{ kind: 'status', status: 'on_leave', startsOn, endsOn },
});
export const suspension = (startsOn: string, endsOn: string) => ({
  ...{ kind: 'status', status: 'suspended', startsOn, endsOn },
  reason: 'Disturbed the choir after two warnings',
  decisionReference: 'MC/31/2019',
});
export const activation = (startsOn: string) => ({ kind: 'status', status: 'active', startsOn });
export const readmission = (startsOn: string, endsOn: string | null = null) => ({
  ...{ kind: 'status', status: 'probation', startsOn, endsOn },
  decisionReference: 'MC/32/2019',
});
export async function termination(browser: TestClient, startsOn: string, code = 'absence') {
  return {
    ...{ kind: 'status', status: 'terminated', startsOn },
    terminationReasonId: await terminationReason(browser, code),
    decisionReference: 'MC/33/2019',
  };
}
export const toSpecialRegular = (startsOn: string) => ({
  ...{ kind: 'category', category: 'special_regular', startsOn },
  decisionReference: 'MC/34/2019',
});
export const move = (sectionId: string, startsOn: string) => ({
  kind: 'section',
  sectionId,
  startsOn,
});

/** Calls off a planned change by its id. */
export const callingOff = (plannedId: string) => ({
  ...{ kind: 'calling_off', plannedId, reason: 'The Council changed its mind' },
});

/** Calls off the last planned change of this kind, which must be accepted. */
export async function callOff(
  head: TestClient,
  personId: string,
  kind: 'status' | 'category' | 'section',
  said: object = {},
): Promise<void> {
  // The day does not matter.
  const { planned } = await possible(head, personId, '2027-01-01');
  const plan = planned.find((item: { kind: string }) => item.kind === kind);
  if (!plan) throw new Error(`No ${kind} is planned`);
  await record(head, personId, { ...callingOff(plan.id), ...said });
}

/** The id of a termination reason, such as `transfer_out`. */
export async function terminationReason(browser: TestClient, code: string): Promise<string> {
  const { lists } = (await browser.get('/api/lists')).body;
  const found = lists.termination_reasons.find((item: { code: string }) => item.code === code);
  if (!found) throw new Error(`There is no termination reason ${code}`);
  return found.id;
}

export const decide = (browser: TestClient, personId: string, decision: object) =>
  browser.post(`/api/people/${personId}/decisions`, decision);

/** Records decisions that must be accepted, one after the other. */
export async function record(head: TestClient, personId: string, ...decisions: object[]) {
  for (const decision of decisions) {
    const { status, body } = await decide(head, personId, decision);
    if (status !== 204) {
      throw new Error(`Not recorded: ${status} ${JSON.stringify([decision, body])}`);
    }
  }
}

/** The status and the code of the answer: `[204]`, or for example `[409, 'membership.…']`. */
export async function answerTo(browser: TestClient, personId: string, decision: object) {
  const { status, body } = await decide(browser, personId, decision);
  return body?.code ? [status, body.code] : [status];
}

/** What can be decided from a day on. */
export const possible = async (browser: TestClient, personId: string, on: string) =>
  (await browser.get(`/api/people/${personId}/decisions?on=${on}`)).body;

/** The periods of one kind on the timeline, the first one first: `['active', from, to]`. */
export async function periodsOf(
  browser: TestClient,
  personId: string,
  kind: 'status' | 'category' | 'section',
) {
  const { items } = (await browser.get(`/api/people/${personId}/timeline`)).body as {
    items: {
      kind: string;
      value: string;
      startsOn: string;
      endsOn: string | null;
      isReplaced: boolean;
    }[];
  };
  return items
    .filter((item) => item.kind === kind && !item.isReplaced)
    .map(({ value, startsOn, endsOn }) => [value, startsOn, endsOn])
    .reverse();
}
