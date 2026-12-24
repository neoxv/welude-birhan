import type { Role } from '@wbssms/shared/identity';
import type { TestClient } from './client.ts';
import type { TestSystem } from './system.ts';

/** Two of the Sections that every system starts with. The others are in `support/settings.ts`. */
export const CHILDREN = '6f0c1f0e-3f0a-4a53-9d0b-0d6c3f1f0001';
export const YOUTH = '6f0c1f0e-3f0a-4a53-9d0b-0d6c3f1f0004';

export interface GrantDetails {
  role: Role;
  sectionId?: string;
  startsOn?: string;
  endsOn?: string;
}

export interface TestUser {
  id: string;
  credentials: { username: string; password: string };
}

/** Creates an account with these roles, the way a System Administrator does. */
export async function createUser(
  administrator: TestClient,
  username: string,
  grants: GrantDetails[] = [],
): Promise<TestUser> {
  const credentials = { username, password: `passphrase-of-${username}` };
  const created = await administrator.post('/api/users', credentials);
  if (created.status !== 201) throw new Error(JSON.stringify(created.body));
  for (const grant of grants) {
    const granted = await administrator.post(`/api/users/${created.body.id}/grants`, grant);
    if (granted.status !== 201) throw new Error(JSON.stringify(granted.body));
  }
  return { id: created.body.id, credentials };
}

/** A new user's browser, signed in with these roles. A Section Head needs a `sectionId`. */
export async function signInWith(system: TestSystem, ...grants: GrantDetails[]) {
  const administrator = await system.signInAsAdministrator();
  const username = `user-${crypto.randomUUID().slice(0, 8)}`;
  const { credentials } = await createUser(administrator, username, grants);
  return system.signIn(credentials);
}

/** The same with one role, in one Section or for the whole school. */
export const signInAs = (system: TestSystem, role: Role, sectionId?: string) =>
  signInWith(system, { role, ...(sectionId && { sectionId }) });
