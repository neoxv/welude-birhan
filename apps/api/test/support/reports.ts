import type { Counts, MemberSummary } from '@wbssms/shared/reports';
import type { TestClient } from './client.ts';

interface Asked {
  search?: object;
  day?: string;
}

const answer = async (request: ReturnType<TestClient['post']>) => {
  const { status, body } = await request;
  return status === 200 ? body : [status, body.code];
};

/** Everyone on the pages of the list, by given name, or `[403, 'app.no_access']`. */
export async function listed(browser: TestClient, asked: Asked = {}) {
  const body = await answer(browser.post('/api/reports/members/list', asked));
  if (Array.isArray(body)) return body;
  return body.items.map(({ givenName }: { givenName: string }) => givenName) as string[];
}

export const summary = (browser: TestClient, asked: Asked = {}) =>
  answer(browser.post('/api/reports/members/summary', asked));

export const totals = (browser: TestClient, day?: string) =>
  answer(browser.get(`/api/reports/school/totals${day ? `?day=${day}` : ''}`));

/** Members, terminated Members and Learners, as `[2, 0, 1]`. */
export const counts = ({ members, terminated, learners }: Counts) => [
  members,
  terminated,
  learners,
];
export const all = (one: Counts): number => counts(one).reduce((sum, count) => sum + count, 0);

/** The rows of a summary that count someone, such as `{ child: [1, 0, 0], null: [0, 0, 2] }`. */
export const rowsOf = (rows: (Counts & { [key: string]: unknown })[]) =>
  Object.fromEntries(
    rows
      .filter((row) => all(row) > 0)
      .map(({ members, terminated, learners, ...group }) => [
        String(Object.values(group)[0]),
        [members, terminated, learners],
      ]),
  );

/** What each of the four ways to count adds up to. */
export const sumsOf = ({ byCategory, byStatus, bySection, byGender }: MemberSummary) =>
  [byCategory, byStatus, bySection, byGender].map((rows: Counts[]) =>
    ['members', 'terminated', 'learners'].map((column) =>
      rows.reduce((sum, row) => sum + row[column as keyof Counts], 0),
    ),
  );
