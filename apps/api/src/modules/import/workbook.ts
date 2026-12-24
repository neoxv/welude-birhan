import { strFromU8, unzipSync } from 'fflate';
import { Parser } from 'saxen';

/**
 * Reads an Excel file (.xlsx) that nobody has checked yet. It runs in a worker of its own, so it may
 * import only what Node can run as it is.
 *
 * The usual libraries give the values of cells and nothing else. An import also has to know that a
 * row is hidden, that cells are merged, that a value comes from a formula, and that Excel has turned
 * a text into a date. Formulas are never evaluated, and macros are refused.
 */

export type FileProblem =
  | 'not_a_workbook'
  | 'old_or_locked'
  | 'has_macros'
  | 'damaged'
  | 'too_large'
  | 'no_headings'
  | 'headings_wrong'
  | 'several_sheets'
  | 'too_many_rows'
  | 'no_rows';

/** The file as a whole cannot be used. It says nothing about what is in the file. */
export class UnusableFile extends Error {
  readonly problem: FileProblem;
  readonly fields: { path: string; message: string }[] | undefined;

  constructor(problem: FileProblem, fields?: { path: string; message: string }[]) {
    super(problem);
    this.problem = problem;
    this.fields = fields;
  }
}

/** Why a cell cannot be read as it was meant. */
export type Trouble =
  'formula' | 'cell_error' | 'cell_damaged' | 'changed_to_date' | 'changed_number' | 'merged';

/** The text in a cell, tidied, or what is wrong with it. */
export type Cell = string | { trouble: Trouble };

export interface Row {
  /** As the spreadsheet counts, from 1. */
  number: number;
  isHidden: boolean;
  /** By column, from 0. Empty cells are left out. */
  cells: Map<number, Cell>;
}

export interface Sheet {
  /** Those that are not empty. */
  rows: Row[];
  /** There were more rows than anyone needs. */
  isCutOff: boolean;
  merges: Range[];
}

export interface Range {
  fromRow: number;
  toRow: number;
  fromColumn: number;
  toColumn: number;
}

/**
 * All parts of the file together, unpacked, and also all that is read of them, for a part can be used
 * more than once. A full template of 5,000 rows takes about 15 MB.
 */
const MAX_UNPACKED = 64 * 1024 * 1024;
/** Longer than any detail may be, so that a longer text is still found to be too long. */
const MAX_TEXT = 1_000;
const MAX_ROW_NUMBER = 1_048_576;
const MAX_COLUMNS = 16_384;
/** Those that are not empty, in the rows that are kept. A full template has 240,000. */
const MAX_CELLS = 500_000;
/** Merged cells and array formulas. */
const MAX_RANGES = 20_000;
/** The longest that a spreadsheet can have. */
const MAX_FORMAT = 255;
/** One long text can be used in every cell, so the whole is limited as well. */
const MAX_TEXT_IN_ALL = 20_000_000;

export function readWorkbook(file: Uint8Array, maxRows: number): Sheet[] {
  const parts = new Parts(file);
  const workbookPath = parts.targetsOf('', '/officeDocument')[0]?.path;
  if (!workbookPath || !parts.has(workbookPath)) throw new UnusableFile('not_a_workbook');

  const sheetIds: string[] = [];
  parts.parse(workbookPath, (tag, attributes) => {
    const id = tag === 'sheet' && Object.entries(attributes()).find(([name]) => /:id$/.test(name));
    if (id) sheetIds.push(id[1]);
  });
  if (sheetIds.length === 0) throw new UnusableFile('not_a_workbook');

  const [strings] = parts.targetsOf(workbookPath, '/sharedStrings');
  const [styles] = parts.targetsOf(workbookPath, '/styles');
  const context = {
    maxRows,
    strings: strings ? readSharedStrings(parts, strings.path) : [],
    isDate: styles ? readDateStyles(parts, styles.path) : [],
    textLeft: MAX_TEXT_IN_ALL,
    cellsLeft: MAX_CELLS,
    rangesLeft: MAX_RANGES,
  };
  const worksheets = parts.targetsOf(workbookPath, '/worksheet');
  return sheetIds.flatMap((id) => {
    const worksheet = worksheets.find((target) => target.id === id);
    return worksheet ? [readSheet(parts, worksheet.path, context)] : [];
  });
}

type Attributes = () => Record<string, string>;
type OnTag = (tag: string, attributes: Attributes) => void;

/** The files that an .xlsx file consists of. */
class Parts {
  readonly #file: Uint8Array;
  readonly #names = new Set<string>();
  #left = MAX_UNPACKED;

  constructor(file: Uint8Array) {
    // Old Excel files, and new ones with a password, are in a container of another kind.
    if (startsWith(file, [0xd0, 0xcf, 0x11, 0xe0])) throw new UnusableFile('old_or_locked');
    if (!startsWith(file, [0x50, 0x4b])) throw new UnusableFile('not_a_workbook');
    this.#file = file;
    let unpacked = 0;
    unzipSync(file, {
      filter: ({ name, originalSize }) => {
        // What is unpacked never gets longer than the size stated here, so nobody gains by lying.
        unpacked += originalSize;
        this.#names.add(name);
        return false;
      },
    });
    if (unpacked > MAX_UNPACKED) throw new UnusableFile('too_large');
    if (!this.has(CONTENT_TYPES)) throw new UnusableFile('not_a_workbook');
    const active = /vbaProject|macrosheets\/|activeX\/|embeddings\//i;
    if (
      [...this.#names].some((name) => active.test(name)) ||
      /macroEnabled/i.test(this.#read(CONTENT_TYPES))
    ) {
      throw new UnusableFile('has_macros');
    }
  }

  has(path: string): boolean {
    return this.#names.has(path);
  }

  /** What a part refers to by relations whose type ends like this. */
  targetsOf(path: string, type: string): { id: string; path: string }[] {
    const [folder, name] = divided(path);
    const relations = `${folder}_rels/${name}.rels`;
    if (!this.has(relations)) return [];
    const targets: { id: string; path: string }[] = [];
    this.parse(relations, (tag, attributes) => {
      if (tag !== 'Relationship') return;
      const { Id = '', Type = '', Target = '', TargetMode } = attributes();
      if (!Type.endsWith(type) || TargetMode === 'External') return;
      // Beginning with a slash it counts from the top, otherwise from the folder of the part.
      const { pathname } = new URL(Target, `file:///${folder}`);
      targets.push({ id: Id, path: decodeURIComponent(pathname.slice(1)) });
    });
    return targets;
  }

  parse(
    path: string,
    onOpen: OnTag,
    onClose: (tag: string) => void = () => {},
    onText: (text: string) => void = () => {},
  ): void {
    const parser = new Parser();
    parser.on('error', () => {
      throw new UnusableFile('damaged');
    });
    // Spreadsheets have no document type, which could define abbreviations that unfold endlessly.
    parser.on('attention', () => {
      throw new UnusableFile('damaged');
    });
    parser.on('openTag', (name, attributes, decode) => {
      onOpen(withoutPrefix(name), () =>
        Object.fromEntries(Object.entries(attributes()).map(([key, text]) => [key, decode(text)])),
      );
    });
    parser.on('closeTag', (name) => onClose(withoutPrefix(name)));
    parser.on('text', (text, decode) => onText(decode(text)));
    parser.on('cdata', (text) => onText(text));
    parser.parse(
      this.#read(path)
        .replace(/^\uFEFF/, '')
        .replace(REFERENCE, possible),
    );
  }

  #read(path: string): string {
    const unpacked = unzipSync(this.#file, { filter: ({ name }) => name === path })[path];
    if (!unpacked) throw new UnusableFile('damaged');
    this.#left -= unpacked.length;
    if (this.#left < 0) throw new UnusableFile('too_large');
    return strFromU8(unpacked);
  }
}

const CONTENT_TYPES = '[Content_Types].xml';

/** A character by its number. One that does not exist would otherwise make the whole file unreadable. */
const REFERENCE = /&#(?:x([\da-f]+)|(\d+));/gi;
const possible = (reference: string, hex?: string, decimal?: string): string => {
  const code = hex ? parseInt(hex, 16) : Number(decimal);
  const isCharacter = code >= 0x20 && code <= 0x10ffff && !(code >= 0xd800 && code <= 0xdfff);
  return isCharacter ? reference : ' ';
};

const startsWith = (file: Uint8Array, bytes: number[]) =>
  bytes.every((byte, index) => file[index] === byte);
const withoutPrefix = (name: string) => name.slice(name.indexOf(':') + 1);
const divided = (path: string): [folder: string, name: string] => {
  const end = path.lastIndexOf('/') + 1;
  return [path.slice(0, end), path.slice(end)];
};

/** Texts are kept once and cells refer to them. A text can consist of pieces in different styles. */
function readSharedStrings(parts: Parts, path: string): string[] {
  const strings: string[] = [];
  const text = new TextCollector();
  parts.parse(
    path,
    (tag) => text.open(tag),
    (tag) => {
      text.close(tag);
      if (tag === 'si') strings.push(text.take());
    },
    (piece) => text.add(piece),
  );
  return strings;
}

/** The text in `<t>` elements, without the hints for pronunciation that some languages have. */
class TextCollector {
  #text = '';
  #isText = false;
  #isHint = false;

  open(tag: string): void {
    if (tag === 't') this.#isText = true;
    if (tag === 'rPh') this.#isHint = true;
  }
  close(tag: string): void {
    if (tag === 't') this.#isText = false;
    if (tag === 'rPh') this.#isHint = false;
  }
  add(piece: string): void {
    if (this.#isText && !this.#isHint && this.#text.length < 2 * MAX_TEXT) this.#text += piece;
  }
  take(): string {
    const text = tidied(this.#text);
    this.#text = '';
    return text;
  }
}

/** One line without the spaces and invisible characters that come with copying and pasting. */
const tidied = (text: string): string =>
  text
    .slice(0, 2 * MAX_TEXT)
    // Excel writes control characters like this, such as the end of a line.
    .replace(/_x([0-9A-F]{4})_/gi, (_, code: string) => String.fromCharCode(parseInt(code, 16)))
    .normalize('NFC')
    .replace(/[\u00AD\u200B-\u200F\u202A-\u202E\u2060\uFEFF]/g, '')
    .replace(/[\s\p{Control}]+/gu, ' ')
    .trim()
    .slice(0, MAX_TEXT)
    // Halves of characters, also from cutting. The database takes none.
    .replace(/\p{Surrogate}/gu, '');

/** For each cell style, whether it shows a number as a date or a time. */
function readDateStyles(parts: Parts, path: string): boolean[] {
  const custom = new Map<string, string>();
  const styles: boolean[] = [];
  let isInCells = false;
  parts.parse(
    path,
    (tag, attributes) => {
      if (tag === 'cellXfs') isInCells = true;
      if (tag === 'numFmt') {
        const { numFmtId = '', formatCode = '' } = attributes();
        custom.set(numFmtId, formatCode);
      }
      if (tag === 'xf' && isInCells) {
        const { numFmtId = '0' } = attributes();
        const format = custom.get(numFmtId);
        styles.push(
          format === undefined
            ? isBuiltInDate(Number(numFmtId))
            : showsDate(format.slice(0, MAX_FORMAT)),
        );
      }
    },
    (tag) => {
      if (tag === 'cellXfs') isInCells = false;
    },
  );
  return styles;
}

const isBuiltInDate = (id: number) =>
  (id >= 14 && id <= 22) ||
  (id >= 27 && id <= 36) ||
  (id >= 45 && id <= 58 && id !== 48 && id !== 49);
/** Without the parts of a format that are not codes: quoted texts, colours and single characters. */
const showsDate = (format: string) =>
  /[ymdhs]/i.test(format.replace(/"[^"]*"|\[[^\]]*\]|[\\_*]./g, ''));

interface Context {
  maxRows: number;
  strings: string[];
  isDate: boolean[];
  textLeft: number;
  cellsLeft: number;
  rangesLeft: number;
}

function readSheet(parts: Parts, path: string, context: Context): Sheet {
  const sheet: Sheet = { rows: [], isCutOff: false, merges: [] };
  const inline = new TextCollector();
  let row: Row = { number: 0, isHidden: false, cells: new Map() };
  let column = -1;
  let cell = { type: '', style: 0, value: '', hasFormula: false };
  let isValue = false;
  const filledByFormulas: Range[] = [];
  const rangeOf = (reference: string): Range => {
    context.rangesLeft -= 1;
    if (context.rangesLeft < 0) throw new UnusableFile('too_large');
    const [from = '', to = from] = reference.split(':');
    const [first, last] = [placeOf(from), placeOf(to)];
    return {
      ...{ fromRow: first.row, toRow: last.row },
      ...{ fromColumn: first.column, toColumn: last.column },
    };
  };

  parts.parse(
    path,
    (tag, attributes) => {
      inline.open(tag);
      switch (tag) {
        case 'row': {
          const { r, hidden } = attributes();
          const number = r === undefined ? row.number + 1 : whole(r);
          // They always ascend. Anything else could show one row and import another.
          if (number <= row.number || number > MAX_ROW_NUMBER) throw new UnusableFile('damaged');
          row = { number, isHidden: isOn(hidden), cells: new Map() };
          column = -1;
          break;
        }
        case 'c': {
          const { r, t = 'n', s = '0' } = attributes();
          column = r === undefined ? column + 1 : placeOf(r).column;
          if (column >= MAX_COLUMNS) throw new UnusableFile('damaged');
          cell = { type: t, style: Number(s), value: '', hasFormula: false };
          break;
        }
        case 'v':
          isValue = true;
          break;
        case 'f': {
          cell.hasFormula = true;
          // One formula can fill other cells too, which then look as if someone had typed them.
          const { t, ref } = attributes();
          if (ref && (t === 'array' || t === 'dataTable')) filledByFormulas.push(rangeOf(ref));
          break;
        }
        case 'mergeCell':
          sheet.merges.push(rangeOf(attributes().ref ?? ''));
      }
    },
    (tag) => {
      inline.close(tag);
      if (tag === 'v') isValue = false;
      if (tag === 'c') {
        const inlineText = inline.take();
        const read = valueOf(cell, inlineText, context);
        if (read !== '') {
          row.cells.set(column, read);
          if (!sheet.isCutOff) context.cellsLeft -= 1;
        }
        if (context.cellsLeft < 0) throw new UnusableFile('too_large');
        if (typeof read === 'string') context.textLeft -= read.length;
        if (context.textLeft < 0) throw new UnusableFile('too_large');
      }
      if (tag === 'row' && row.cells.size > 0) {
        if (sheet.rows.length < context.maxRows) sheet.rows.push(row);
        else sheet.isCutOff = true;
      }
    },
    (text) => {
      if (isValue) cell.value += text;
      else inline.add(text);
    },
  );
  for (const { fromRow, toRow, fromColumn, toColumn } of filledByFormulas) {
    for (const { number, cells } of sheet.rows) {
      if (number > toRow) break;
      if (number < fromRow) continue;
      for (const place of cells.keys()) {
        if (place >= fromColumn && place <= toColumn) cells.set(place, { trouble: 'formula' });
      }
    }
  }
  return sheet;
}

function valueOf(
  {
    type,
    style,
    value,
    hasFormula,
  }: { type: string; style: number; value: string; hasFormula: boolean },
  inlineText: string,
  { strings, isDate }: Context,
): Cell {
  // Its result may be out of date, or missing, and is never worked out here.
  if (hasFormula) return { trouble: 'formula' };
  if (type === 'inlineStr') return inlineText;
  if (value.trim() === '') return '';
  switch (type) {
    case 's':
      return strings[Number(value)] ?? { trouble: 'cell_damaged' };
    case 'str':
      return tidied(value);
    case 'b':
      return value.trim() === '1' ? 'TRUE' : 'FALSE';
    case 'e':
      return { trouble: 'cell_error' };
    case 'd':
      return { trouble: 'changed_to_date' };
    default: {
      const number = Number(value);
      if (!Number.isFinite(number)) return { trouble: 'cell_damaged' };
      if (isDate[style]) return { trouble: 'changed_to_date' };
      // Excel keeps 15 digits, and turns the rest into zeros.
      return Math.abs(number) >= 1e15 ? { trouble: 'changed_number' } : String(number);
    }
  }
}

const isOn = (value: string | undefined) => value === '1' || value === 'true';

function whole(text: string): number {
  const number = Number(text);
  if (!Number.isInteger(number) || number < 0) throw new UnusableFile('damaged');
  return number;
}

/** `C5` is column 2 of row 5. */
function placeOf(reference: string): { row: number; column: number } {
  const [, letters, digits] = /^\$?([A-Z]{1,3})\$?(\d{1,7})$/.exec(reference) ?? [];
  if (!letters || !digits) throw new UnusableFile('damaged');
  let column = 0;
  for (const letter of letters) column = column * 26 + letter.charCodeAt(0) - 64;
  return { row: Number(digits), column: column - 1 };
}

/** The reverse for the column: 2 is `C`. */
export function lettersOf(column: number): string {
  const last = String.fromCharCode(65 + (column % 26));
  return column < 26 ? last : lettersOf(Math.floor(column / 26) - 1) + last;
}
