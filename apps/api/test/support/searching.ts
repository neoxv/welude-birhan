import type { TestClient } from './client.ts';

/** What the register answers to a search. */
export const search = (browser: TestClient, wanted: object) =>
  browser.post('/api/people/search', wanted);

/** The given names of the people found, in their order, or why the search was refused. */
export async function found(browser: TestClient, wanted: object): Promise<unknown[]> {
  const { status, body } = await search(browser, wanted);
  if (status !== 200) return [status, body.code];
  const names = body.items.map(({ givenName }: { givenName: string }) => givenName);
  // The number of people must never tell of anyone who is left out.
  if (body.total !== names.length) throw new Error(`${body.total} people, ${names.length} shown`);
  return names;
}
