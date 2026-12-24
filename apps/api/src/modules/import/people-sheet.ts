import type { HeadingProblem, ImportColumn } from '@wbssms/shared/import';
import { plain } from './plain.ts';
import {
  type Cell,
  lettersOf,
  type Range,
  type Row,
  type Sheet,
  UnusableFile,
} from './workbook.ts';

/** What the rest of the import needs to know of a file. */
export interface PeopleSheet {
  rows: PeopleRow[];
  exampleRows: number[];
  absentColumns: ImportColumn[];
}

export interface PeopleRow {
  number: number;
  isHidden: boolean;
  /** Without the empty ones. */
  cells: Partial<Record<ImportColumn, Cell>>;
}

export interface Template {
  /** The heading of each column. */
  headings: Record<ImportColumn, string>;
  /** Files without one column of each group cannot be checked. */
  needed: ImportColumn[][];
  /** The names in the row that shows how to fill in the template. */
  example: Pick<Record<ImportColumn, string>, 'fatherName' | 'grandfatherName'>;
  maxRows: number;
}

/** Of those that are wrong, so many are listed. */
const MOST_HEADINGS = 20;
/** Of the examples that were left out, so many are listed. */
const MOST_EXAMPLES = 20;

/** People put a title above the headings. */
const ROWS_ABOVE = 20;
/** Room for those, and for the example. */
export const rowsToRead = ({ maxRows }: Template): number => maxRows + ROWS_ABOVE + 1;

/** Finds the sheet with the people and the columns in it, whatever their order. */
export function findPeople(sheets: Sheet[], template: Template): PeopleSheet {
  const columns = new Map(
    Object.entries(template.headings).map(([column, heading]) => [
      plain(heading),
      column as ImportColumn,
    ]),
  );
  const found = sheets.flatMap((sheet) => {
    const headingRow = sheet.rows.slice(0, ROWS_ABOVE).find((row) => {
      const known = [...row.cells.values()].map((cell) => columnOf(cell, columns));
      // Other sheets of the template name some columns too, but not the names of people.
      const names = ['givenName', 'fatherName', 'grandfatherName'] as const;
      return known.filter(Boolean).length >= 4 && names.some((name) => known.includes(name));
    });
    return headingRow ? [{ sheet, headingRow }] : [];
  });
  if (found.length === 0) throw new UnusableFile('no_headings');

  const read = found.map((each) => readPeople(each.sheet, each.headingRow, columns, template));
  const filled = read.filter(({ rows }) => rows.length > 0);
  if (filled.length > 1) throw new UnusableFile('several_sheets');
  const [people = read[0]!] = filled;
  const { headingProblems } = people;
  if (headingProblems.length > 0) {
    throw new UnusableFile('headings_wrong', [
      ...headingProblems.slice(0, MOST_HEADINGS),
      ...(headingProblems.length > MOST_HEADINGS ? [{ path: '', message: 'more' }] : []),
    ]);
  }
  if (people.isTooLong) throw new UnusableFile('too_many_rows');
  if (people.rows.length === 0) throw new UnusableFile('no_rows');
  const { rows, exampleRows, absentColumns } = people;
  return { rows, exampleRows, absentColumns };
}

function readPeople(
  sheet: Sheet,
  headingRow: Row,
  columns: Map<string, ImportColumn>,
  { needed, example, maxRows }: Template,
) {
  const headingProblems: { path: string; message: HeadingProblem }[] = [];
  const places = new Map<number, ImportColumn>();
  for (const [place, cell] of headingRow.cells) {
    const column = columnOf(cell, columns);
    if (!column) continue;
    if ([...places.values()].includes(column)) {
      headingProblems.push({ path: lettersOf(place), message: 'twice' });
    }
    places.set(place, column);
  }
  const present = new Set(places.values());
  for (const group of needed) {
    if (!group.some((column) => present.has(column))) {
      headingProblems.push({ path: group[0]!, message: 'missing' });
    }
  }

  const rows: PeopleRow[] = [];
  const exampleRows: number[] = [];
  const unknown = new Set<number>();
  for (const { number, isHidden, cells: all } of sheet.rows) {
    if (number <= headingRow.number) continue;
    const cells: PeopleRow['cells'] = {};
    const elsewhere: number[] = [];
    for (const [place, cell] of all) {
      const column = places.get(place);
      if (column) cells[column] = cell;
      else elsewhere.push(place);
    }
    const isExample = (['fatherName', 'grandfatherName'] as const).every((name) => {
      const cell = cells[name];
      return typeof cell === 'string' && plain(cell) === plain(example[name]);
    });
    if (isExample) {
      if (exampleRows.length < MOST_EXAMPLES) exampleRows.push(number);
      continue;
    }
    // Whatever stands in a column without a known heading would be lost without a word.
    for (const place of elsewhere) unknown.add(place);
    rows.push({ number, isHidden, cells });
  }
  for (const place of [...unknown].sort((a, b) => a - b)) {
    headingProblems.push({ path: lettersOf(place), message: 'unknown' });
  }
  markMerged(rows, places, sheet.merges);
  return {
    rows,
    exampleRows,
    headingProblems,
    absentColumns: [...columns.values()].filter((column) => !present.has(column)),
    isTooLong: sheet.isCutOff || rows.length > maxRows,
  };
}

/** Of merged cells, only the first has the value. Nobody can tell which rows it was meant for. */
function markMerged(rows: PeopleRow[], places: Map<number, ImportColumn>, merges: Range[]) {
  for (const { fromRow, toRow, fromColumn, toColumn } of merges) {
    const columns = [...places].filter(([place]) => place >= fromColumn && place <= toColumn);
    if (columns.length === 0) continue;
    for (const row of rows) {
      if (row.number < fromRow || row.number > toRow) continue;
      for (const [, column] of columns) row.cells[column] = { trouble: 'merged' };
    }
  }
}

const columnOf = (cell: Cell, columns: Map<string, ImportColumn>) =>
  typeof cell === 'string' ? columns.get(plain(cell)) : undefined;
