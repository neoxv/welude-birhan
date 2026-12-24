import { PDFiumLibrary } from '@hyzyla/pdfium';
import { strFromU8, unzipSync } from 'fflate';
import readExcelFile from 'read-excel-file/node';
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

export type ReportPath =
  | 'members/list'
  | 'members/summary'
  | 'school/totals'
  | 'attendance/summary'
  | 'attendance/sessions'
  | 'attendance/people'
  | 'school/attendance';

export const save = (browser: TestClient, report: ReportPath, asked: object) =>
  browser.post(`/api/reports/${report}/file`, asked);

/** Saves a report that must be allowed, and gives the file. */
export async function saved(browser: TestClient, report: ReportPath, asked: object) {
  const { status, body, headers } = await save(browser, report, asked);
  if (status !== 200) throw new Error(`Not saved: ${status} ${JSON.stringify(body)}`);
  return { file: body as Uint8Array, headers };
}

type SheetCells = (string | number | null)[][];

/** The sheets of an Excel file, read by a library that had no part in making it. */
export async function readWorkbook(file: Uint8Array) {
  const sheets = await readExcelFile(Buffer.from(file));
  return sheets.map(({ sheet, data }) => ({ name: sheet, rows: data as SheetCells }));
}

/** Everything that is written in an Excel file. */
export const inflated = (file: Uint8Array): string =>
  Object.values(unzipSync(file))
    .map((part) => strFromU8(part))
    .join('\n');

/** The rows of a CSV file, by the rules of RFC 4180. */
export function readCsv(file: Uint8Array): string[][] {
  const text = new TextDecoder('utf-8', { ignoreBOM: true }).decode(file);
  if (!text.startsWith('\uFEFF')) throw new Error('Excel needs the mark at the beginning');
  const rows: string[][] = [];
  for (const line of text.slice(1).split('\r\n')) {
    if (line === '') continue;
    rows.push(
      [...line.matchAll(/(?:^|,)(?:"((?:[^"]|"")*)"|([^",]*))/g)].map(
        ([, quoted, plain]) => quoted?.replaceAll('""', '"') ?? plain!,
      ),
    );
  }
  return rows;
}

/** The text of each page of a PDF file, read by the program that shows PDF files in Chrome. */
export async function readPages(file: Uint8Array): Promise<string[]> {
  const pdfium = await PDFiumLibrary.init();
  try {
    const document = await pdfium.loadDocument(file);
    const pages = [...document.pages()].map((page) => page.getText().replace(/\s+/g, ' '));
    document.destroy();
    return pages;
  } finally {
    pdfium.destroy();
  }
}
