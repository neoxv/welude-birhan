import type { Role } from '@wbssms/shared/identity';
import { type Names, uniquePerson } from './people.ts';
import { ADMINISTRATOR, type Page, signIn, uniqueName } from './test.ts';

/**
 * Signs in as a new user with this role. The account is made with requests to the API, because the
 * pages for it have tests of their own. `section` is the name of a Section, such as `Children`.
 */
export async function signInAs(page: Page, role: Role, section?: string): Promise<void> {
  await signIn(page, await makeUser(page, { role, section }));
}

/**
 * Signs in as a new HR Head who may record decisions: their account is linked to them. Gives their
 * names in the register.
 */
export async function signInAsHrHead(page: Page): Promise<Names> {
  const person = uniquePerson('Tigist');
  await signIn(page, await makeUser(page, { role: 'hr_head', person }));
  return person;
}

interface NewUser {
  role: Role;
  section?: string | undefined;
  /** Is registered, and linked to the account. */
  person?: Names;
}

async function makeUser(page: Page, { role, section, person }: NewUser) {
  const credentials = { username: uniqueName('user'), password: 'made-up-passphrase' };
  await page.goto('/login');
  await page.evaluate(
    async ({ administrator, credentials, role, section, person }) => {
      type Answer = { id: string; items: { id: string; name: string }[] };
      const send = async (method: string, path: string, body?: object) => {
        const response = await fetch(`/api${path}`, {
          method,
          headers: { 'content-type': 'application/json' },
          ...(body && { body: JSON.stringify(body) }),
        });
        if (!response.ok) throw new Error(`${method} ${path}: ${await response.text()}`);
        return (response.status === 204 ? undefined : await response.json()) as Answer;
      };
      const addUser = async (account: object, grant: object) => {
        const { id } = await send('POST', '/users', account);
        await send('POST', `/users/${id}/grants`, grant);
        return id;
      };
      const register = async (names: object) => {
        const birthDate = { date: '1980-01-01', precision: 'day' };
        const search = { ...names, as: 'learner', birthDate, phones: [] };
        const { items } = await send('POST', '/duplicates/search', search);
        return send('POST', '/people', {
          ...names,
          personal: { gender: 'female', birthDate },
          contact: { phones: ['0911 23 45 67'] },
          notDuplicateOf: items.map(({ id }) => id),
        });
      };

      await send('POST', '/session', administrator);
      const sections = await send('GET', '/sections');
      const sectionId = sections.items.find(({ name }) => name === section)?.id;
      const id = await addUser(credentials, { role, ...(sectionId && { sectionId }) });
      if (person) {
        const officer = { ...credentials, username: `${credentials.username}-officer` };
        await addUser(officer, { role: 'records_officer' });
        await send('DELETE', '/session');
        await send('POST', '/session', officer);
        const { id: personId } = await register(person);
        await send('DELETE', '/session');
        await send('POST', '/session', administrator);
        await send('PUT', `/users/${id}/person`, { personId });
      }
      await send('DELETE', '/session');
    },
    { administrator: ADMINISTRATOR, credentials, role, section, person },
  );
  return credentials;
}
