import type { Cell, Sheet } from './report-content.ts';

/**
 * A CSV file of one table that Excel opens correctly: the mark at the beginning tells it that the
 * text is UTF-8, without which Amharic is garbled.
 */
export function makeCsv({ tables: [table, ...others] }: Sheet): Buffer {
  if (!table || others.length > 0) throw new Error('A CSV file holds one table');
  const lines = [table.columns.map(({ label }) => label), ...table.rows].map((row) =>
    row.map(written).join(','),
  );
  return Buffer.from(`\uFEFF${lines.join('\r\n')}\r\n`, 'utf8');
}

function written(cell: Cell): string {
  if (cell === null) return '';
  if (typeof cell === 'number') return String(cell);
  const text = asText(cell);
  return /[",;\t\r\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
}

/** What makes a spreadsheet run a text as a formula, also after spaces and in wide letters. */
const FORMULA = /^\s*[=+\-@\uFF1D\uFF0B\uFF0D\uFF20]|^[\t\r\n]/;
/** As `shownPhone` writes them. No spreadsheet takes digits in such groups for a formula. */
const PHONE = /^\+251 \d\d \d{3} \d{4}$/;

/** An apostrophe in front keeps a text from being run. It is there to be seen, but harmless. */
const asText = (text: string): string =>
  FORMULA.test(text) && !PHONE.test(text) ? `'${text}` : text;
