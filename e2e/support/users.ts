import type { Role } from '@wbssms/shared/identity';
import { ADMINISTRATOR, type Page, signIn, uniqueName } from './test.ts';

/**
 * Signs in as a new user with this role. The account is made with requests to the API, because the
 * pages for it have tests of their own. `section` is the name of a Section, such as `Children`.
 */
export async function signInAs(page: Page, role: Role, section?: string): Promise<void> {
  const credentials = { username: uniqueName('user'), password: 'made-up-passphrase' };
  await page.goto('/login');
  await page.evaluate(
    async ({ administrator, credentials, role, section }) => {
      const send = async (method: string, path: string, body?: object) => {
        const response = await fetch(`/api${path}`, {
          method,
          headers: { 'content-type': 'application/json' },
          ...(body && { body: JSON.stringify(body) }),
        });
        if (!response.ok) throw new Error(`${method} ${path}: ${await response.text()}`);
        return response.status === 204
          ? undefined
          : ((await response.json()) as { id: string; items: { id: string; name: string }[] });
      };
      await send('POST', '/session', administrator);
      const user = await send('POST', '/users', credentials);
      const sections = await send('GET', '/sections');
      const sectionId = sections!.items.find(({ name }) => name === section)?.id;
      await send('POST', `/users/${user!.id}/grants`, { role, ...(sectionId && { sectionId }) });
      await send('DELETE', '/session');
    },
    { administrator: ADMINISTRATOR, credentials, role, section },
  );
  await signIn(page, credentials);
}
