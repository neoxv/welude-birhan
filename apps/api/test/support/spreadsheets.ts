import { ImportColumn } from '@wbssms/shared/import';
import { strToU8, zipSync } from 'fflate';
import english from '../../../../packages/shared/locales/en/import.json' with { type: 'json' };
import type { TestClient } from './client.ts';

/**
 * Spreadsheet files as volunteers make them. They are written by hand and not with the library that
 * makes the template, because a file can have what no library writes: a broken part, a hidden row, a
 * date that Excel made of a text.
 */

/** What a cell can hold besides text. */
export type TestCell =
  | string
  | number
  | null
  | { formula: string; result?: string }
  | { date: number }
  | { error: string }
  | { inline: string }
  | { yes: boolean };

export interface TestRow {
  cells: TestCell[];
  hidden?: boolean;
}

export interface TestSheet {
  name?: string;
  rows: (TestCell[] | TestRow)[];
  /** Such as `A2:A3`. */
  merged?: string[];
}

const escaped = (text: string) =>
  text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');

export const letterOf = (column: number): string =>
  column < 26
    ? String.fromCharCode(65 + column)
    : letterOf(Math.floor(column / 26) - 1) + letterOf(column % 26);

/** The parts of a workbook by their path, to be changed before `packed`. */
export function partsOf(...sheets: TestSheet[]): Record<string, string> {
  const strings: string[] = [];
  const numbers = new Map<string, number>();
  const shared = (text: string) => {
    if (!numbers.has(text)) numbers.set(text, strings.push(text) - 1);
    return numbers.get(text)!;
  };
  const written = (cell: TestCell, place: string): string => {
    if (cell === null || cell === '') return '';
    if (typeof cell === 'string') return `<c r="${place}" t="s"><v>${shared(cell)}</v></c>`;
    if (typeof cell === 'number') return `<c r="${place}"><v>${cell}</v></c>`;
    if ('formula' in cell) {
      const { formula, result = '' } = cell;
      return `<c r="${place}" t="str"><f>${escaped(formula)}</f><v>${escaped(result)}</v></c>`;
    }
    if ('date' in cell) return `<c r="${place}" s="1"><v>${cell.date}</v></c>`;
    if ('error' in cell) return `<c r="${place}" t="e"><v>${cell.error}</v></c>`;
    if ('yes' in cell) return `<c r="${place}" t="b"><v>${cell.yes ? 1 : 0}</v></c>`;
    return `<c r="${place}" t="inlineStr"><is><r><t>${escaped(cell.inline)}</t></r></is></c>`;
  };
  const main = 'xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"';
  const relations = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
  const packaged = 'http://schemas.openxmlformats.org/package/2006';
  const worksheets = sheets.map(({ rows, merged = [] }) => {
    const data = rows.map((row, index) => {
      const { cells, hidden = false } = Array.isArray(row) ? { cells: row } : row;
      const inside = cells.map((cell, column) => written(cell, `${letterOf(column)}${index + 1}`));
      return `<row r="${index + 1}"${hidden ? ' hidden="1"' : ''}>${inside.join('')}</row>`;
    });
    const merges = merged.map((range) => `<mergeCell ref="${range}"/>`).join('');
    return `<worksheet ${main}><sheetData>${data.join('')}</sheetData>${
      merges && `<mergeCells>${merges}</mergeCells>`
    }</worksheet>`;
  });
  return {
    '[Content_Types].xml': `<Types xmlns="${packaged}/content-types"><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/></Types>`,
    '_rels/.rels': `<Relationships xmlns="${packaged}/relationships"><Relationship Id="rId1" Type="${relations}/officeDocument" Target="xl/workbook.xml"/></Relationships>`,
    'xl/workbook.xml': `<workbook ${main} xmlns:r="${relations}"><sheets>${sheets
      .map(
        ({ name }, i) =>
          `<sheet name="${name ?? `Sheet${i + 1}`}" sheetId="${i + 1}" r:id="s${i}"/>`,
      )
      .join('')}</sheets></workbook>`,
    'xl/_rels/workbook.xml.rels': `<Relationships xmlns="${packaged}/relationships">${sheets
      .map(
        (_, i) =>
          `<Relationship Id="s${i}" Type="${relations}/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`,
      )
      .join(
        '',
      )}<Relationship Id="t" Type="${relations}/sharedStrings" Target="sharedStrings.xml"/><Relationship Id="u" Type="${relations}/styles" Target="styles.xml"/></Relationships>`,
    ...Object.fromEntries(worksheets.map((xml, i) => [`xl/worksheets/sheet${i + 1}.xml`, xml])),
    'xl/sharedStrings.xml': `<sst ${main}>${strings
      .map((text) => `<si><t xml:space="preserve">${escaped(text)}</t></si>`)
      .join('')}</sst>`,
    'xl/styles.xml': `<styleSheet ${main}><cellXfs><xf numFmtId="0"/><xf numFmtId="14"/></cellXfs></styleSheet>`,
  };
}

export const packed = (parts: Record<string, string | Uint8Array>): Uint8Array =>
  zipSync(
    Object.fromEntries(
      Object.entries(parts).map(([path, part]) => [
        path,
        typeof part === 'string' ? strToU8(part) : part,
      ]),
    ),
  );

export const workbook = (...sheets: TestSheet[]): Uint8Array => packed(partsOf(...sheets));

/** A person by the columns of the template. */
export type TypedPerson = Partial<Record<ImportColumn, TestCell>>;

export const HEADINGS = ImportColumn.options.map((column) => english.columns[column].name);
export const cellsOf = (person: TypedPerson): TestCell[] =>
  ImportColumn.options.map((column) => person[column] ?? null);

/** The template, filled in with these people from row 2 on. */
export const peopleFile = (...people: TypedPerson[]): Uint8Array =>
  workbook({ name: 'People', rows: [HEADINGS, ...people.map(cellsOf)] });

/** Nineteen years old on 2026-12-20, with only what a Learner needs. */
export const YONAS_ROW: TypedPerson = {
  givenName: 'Yonas',
  fatherName: 'Tesfaye',
  grandfatherName: 'Bekele',
  gender: 'Male',
  birthDate: '01/01/2000',
  phone: '0911234567',
};
/** Ten years old, with a guardian. */
export const HANA_ROW: TypedPerson = {
  givenName: 'Hana',
  fatherName: 'Dawit',
  grandfatherName: 'Alemu',
  gender: 'Female',
  birthDate: '21/01/2009',
  guardianGivenName: 'Sara',
  guardianFatherName: 'Girma',
  guardianGrandfatherName: 'Wolde',
  guardianPhone: '0933000001',
};
/** Thirty years old, and Regular for some of them. */
export const REGULAR_ROW: TypedPerson = {
  givenName: 'Meron',
  fatherName: 'Kebede',
  grandfatherName: 'Assefa',
  gender: 'Female',
  birthDate: '10/02/1989',
  phone: '0944000001',
  category: 'Regular',
  yearJoined: '2010',
  believerDeclared: 'Yes',
  bylawsAccepted: 'Yes',
  completionVerified: 'Yes',
};

/** Checks a file that must be accepted, and gives the batch. */
export async function check(officer: TestClient, file: Uint8Array) {
  const { status, body } = await officer.upload('/api/import/batches', file);
  if (status !== 201) throw new Error(`Not accepted: ${status} ${JSON.stringify(body)}`);
  return body;
}

/** Every row of a batch, page by page. */
export async function rowsOf(officer: TestClient, batchId: string, state?: string) {
  const items = [];
  for (let page = 1; ; page++) {
    const query = `page=${page}${state ? `&state=${state}` : ''}`;
    const { body } = await officer.get(`/api/import/batches/${batchId}/rows?${query}`);
    items.push(...body.items);
    if (items.length >= body.total) return items;
  }
}

/** What is wrong with these people, one list for each: `['phone import.phone_wrong']`. */
export async function problemsOf(officer: TestClient, ...people: TypedPerson[]) {
  const { id } = await check(officer, peopleFile(...people));
  return (await rowsOf(officer, id)).map(({ problems }) =>
    problems.map(
      ({ column, code }: { column: string | null; code: string }) => `${column} ${code}`,
    ),
  );
}

/** Asks for these rows to enter the register, by their numbers in the spreadsheet. */
export const tryToCommit = (officer: TestClient, batchId: string, rows: number[]) =>
  officer.post(`/api/import/batches/${batchId}/commits`, { rows });

/** Commits rows, which must be answered, or else every row that is ready. */
export async function commit(officer: TestClient, batchId: string, rows?: number[]) {
  const ready = async () => (await officer.get(`/api/import/batches/${batchId}`)).body.readyRows;
  const { status, body } = await tryToCommit(officer, batchId, rows ?? (await ready()));
  if (status !== 201) throw new Error(`Not committed: ${status} ${JSON.stringify(body)}`);
  return body;
}

/** Decides about a row: leaves it out, or says of everyone alike whether they are the same. */
export async function decide(
  officer: TestClient,
  batchId: string,
  number: number,
  answer: 'same' | 'other' | 'leave out' | ((duplicate: TestDuplicate) => 'same' | 'other'),
) {
  const row = (await rowsOf(officer, batchId)).find((each) => each.number === number);
  const questions = (row.duplicates as TestDuplicate[]).filter(({ isSame }) => !isSame);
  return officer.put(`/api/import/batches/${batchId}/rows/${number}/decision`, {
    leaveOut: answer === 'leave out',
    answers:
      answer === 'leave out'
        ? []
        : questions.map((duplicate) => ({
            id: duplicate.id,
            answer: typeof answer === 'function' ? answer(duplicate) : answer,
          })),
  });
}
interface TestDuplicate {
  id: string;
  about: 'person' | 'guardian';
  isSame: boolean;
  person: { id: string } | null;
  row: { number: number; as: string } | null;
}

/** Checks a file with these people and commits all that is ready. */
export async function importPeople(officer: TestClient, ...people: TypedPerson[]) {
  const { id } = await check(officer, peopleFile(...people));
  const answer = await commit(officer, id);
  const rows = await rowsOf(officer, id);
  return {
    batchId: id as string,
    answer,
    rows,
    /** The ids of the people in the register, by row. */
    ids: rows.map(({ committed }) => committed?.personId as string),
  };
}
