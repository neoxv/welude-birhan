import { cellsOf, HEADINGS, packed, partsOf, YONAS_ROW } from './spreadsheets.ts';

/** A good file with one person in it, to make files from that are broken or do harm. */

export const SHEET = 'xl/worksheets/sheet1.xml';
export const STRINGS = 'xl/sharedStrings.xml';
export const parts = () => partsOf({ rows: [HEADINGS, cellsOf(YONAS_ROW)] });
/** The file with something else in a part, or with more in it. */
export const changed = (path: string, from: string | RegExp, to: string) =>
  packed({ ...parts(), [path]: parts()[path]!.replace(from, () => to) });
export const withRows = (rows: string) => changed(SHEET, '</sheetData>', `${rows}</sheetData>`);
