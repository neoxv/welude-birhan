import writeExcelFile, { type CellObject, type Row } from 'write-excel-file/node';
import { textsIn } from '../../platform/texts.ts';
import type { Cell, Sheet } from './report-content.ts';

const HEADING = { fontWeight: 'bold', backgroundColor: '#E7EFE9' } as const;
const MM_PER_CHARACTER = 1.9;

/** An Excel file: the tables on the first sheet, and what they are about on the second. */
export function makeWorkbook({ title, about, tables, language }: Sheet): Promise<Buffer> {
  const t = textsIn(language);
  const data = tables.flatMap(({ title: heading, columns, rows, total }, index): Row[] => [
    ...(index > 0 ? [[]] : []),
    // The heading of a table that counts is the name of its first column too.
    columns.map(({ label }, place) => typed(place === 0 && heading ? heading : label, HEADING)),
    ...rows.map((row) => row.map((cell) => typed(cell))),
    ...(total ? [total.map((cell) => typed(cell, { fontWeight: 'bold' }))] : []),
  ]);
  const widest = tables.map(({ columns }) => columns).sort((a, b) => b.length - a.length)[0] ?? [];
  return writeExcelFile([
    {
      sheet: nameOfSheet(title),
      data,
      columns: widest.map(({ width }) => ({ width: Math.round(width / MM_PER_CHARACTER) })),
      // The headings of a list stay in view.
      ...(tables.length === 1 && { stickyRowsCount: 1 }),
    },
    {
      sheet: nameOfSheet(t('reports:file.about', {})),
      data: [
        [typed(title, { fontWeight: 'bold' })],
        ...about.map(([name, value]) => [typed(name), typed(value)]),
      ],
      columns: [{ width: 32 }, { width: 60 }],
    },
  ]).toBuffer();
}

/** States the type, so that a text is never read as a formula, a number or a date. */
function typed(value: Cell, style: Partial<CellObject> = {}): CellObject | null {
  if (value === null || value === '') return null;
  return typeof value === 'number'
    ? ({ ...style, value, type: Number } as CellObject)
    : ({ ...style, value, type: String, format: '@' } as CellObject);
}

/** Excel refuses longer names, and some signs in them. */
const nameOfSheet = (title: string): string => title.replace(/[[\]:*?/\\]/g, ' ').slice(0, 31);
