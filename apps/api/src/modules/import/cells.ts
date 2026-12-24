import {
  type Calendar,
  type EnteredDate,
  type IsoDate,
  problemWith,
  recordDate,
  type RecordedDate,
  spanOf,
} from '@wbssms/shared/calendar';
import type { ImportColumn, ImportProblem, ImportProblemReason } from '@wbssms/shared/import';
import type { ZodType } from 'zod';
import type { PeopleRow } from './people-sheet.ts';
import { plain } from './plain.ts';

/** Something that the cell does not say, because it is empty or wrong. */
type Unknown = undefined;

/**
 * The cells of one row, read as what each column is for. Whatever is wrong is noted once, by its
 * column, and then counts as unknown, so that one mistake does not lead to complaints about others.
 */
export class Cells {
  readonly problems: ImportProblem[] = [];
  readonly #cells: PeopleRow['cells'];
  readonly #today: IsoDate;

  constructor(cells: PeopleRow['cells'], today: IsoDate) {
    this.#cells = cells;
    this.#today = today;
    for (const [column, cell] of Object.entries(cells)) {
      if (typeof cell !== 'string') this.refuse(column as ImportColumn, cell.trouble);
    }
  }

  refuse(column: ImportColumn, reason: ImportProblemReason): void {
    this.problems.push({ column, code: `import.${reason}` });
  }

  /** Whether anything is in the cell, right or wrong. */
  has(column: ImportColumn): boolean {
    return this.#cells[column] !== undefined;
  }

  hasProblem(...columns: ImportColumn[]): boolean {
    return this.problems.some(({ column }) => column !== null && columns.includes(column));
  }

  hasReason(column: ImportColumn, reason: ImportProblemReason): boolean {
    return this.problems.some((one) => one.column === column && one.code === `import.${reason}`);
  }

  /** The text, by the same rule as in a request. `reason` says what is wrong otherwise. */
  text<T>(column: ImportColumn, rule: ZodType<T>, reason: ImportProblemReason): T | Unknown {
    const text = this.typed(column);
    if (text === undefined) return undefined;
    const { data, success } = rule.safeParse(text);
    if (!success) this.refuse(column, reason);
    return data;
  }

  /** Notes that the cell is empty, unless it was refused already. */
  require(...columns: ImportColumn[]): void {
    for (const column of columns) if (!this.has(column)) this.refuse(column, 'missing');
  }

  /** One of the values on offer, by its English name. */
  choice<T>(column: ImportColumn, offered: ReadonlyMap<string, T>): T | Unknown {
    const text = this.typed(column);
    if (text === undefined) return undefined;
    const chosen = offered.get(plain(text));
    if (chosen === undefined) this.refuse(column, 'not_in_list');
    return chosen;
  }

  /** Several of them, separated by commas. */
  choices<T>(column: ImportColumn, offered: ReadonlyMap<string, T>): T[] {
    const text = this.typed(column) ?? '';
    const single = offered.get(plain(text));
    if (single !== undefined) return [single];
    const names = text.split(/[,;]/).map(plain).filter(Boolean);
    const chosen = names.flatMap((name) => offered.get(name) ?? []);
    if (chosen.length < names.length) this.refuse(column, 'not_in_list');
    return chosen;
  }

  confirmed(column: ImportColumn): boolean | Unknown {
    const text = this.typed(column);
    if (text === undefined) return undefined;
    if (['yes', 'y', 'true'].includes(plain(text))) return true;
    if (['no', 'n', 'false'].includes(plain(text))) return false;
    this.refuse(column, 'not_yes_or_no');
    return undefined;
  }

  /** A date in the Ethiopian calendar: `14/05/2011`, or `05/2011` or `2011` if no more is known. */
  date(column: ImportColumn): RecordedDate | Unknown {
    const text = this.typed(column);
    if (text === undefined) return undefined;
    const entered = dateIn(text.replace(/ ?E\.? ?C\.?$/i, ''), 'ethiopian');
    if (entered) return this.#recorded(column, entered);
    this.refuse(column, 'date_wrong');
    return undefined;
  }

  /**
   * The Gregorian date that someone typed by mistake: what was typed is one and lies in the past, but
   * not in the Ethiopian calendar. With `latest` it is one that is still to come, up to that day.
   */
  gregorianDate(column: ImportColumn, latest?: IsoDate): RecordedDate | Unknown {
    const text = this.typed(column) ?? '';
    // As computers write it. No paper form has a date in this order.
    const [, year, month, day] = /^(\d{4})-(\d{2})-(\d{2})$/.exec(text) ?? [];
    const typed = year ? `${day}/${month}/${year}` : text.replace(/ ?G\.? ?C\.?$/i, '');
    const sensible = (calendar: Calendar) => {
      const entered = dateIn(typed, calendar);
      if (!entered || problemWith(entered)) return undefined;
      const recorded = recordDate(entered, this.#today);
      return spanOf(recorded).first <= (latest ?? this.#today) ? recorded : undefined;
    };
    const isNamed = typed !== text;
    if (!isNamed && sensible('ethiopian')) return undefined;
    const gregorian = sensible('gregorian');
    const isOver = latest && gregorian && spanOf(gregorian).last < this.#today;
    return isOver ? undefined : gregorian;
  }

  /** A date that has to be known to the day. */
  fullDate(column: ImportColumn): IsoDate | Unknown {
    const recorded = this.date(column);
    if (!recorded || recorded.precision === 'day') return recorded?.date;
    this.refuse(column, 'full_date_wrong');
    return undefined;
  }

  age(column: ImportColumn): RecordedDate | Unknown {
    const text = this.typed(column);
    if (text === undefined) return undefined;
    const age = /^\d{1,3}$/.test(text) ? Number(text) : -1;
    return this.#recorded(column, { calendar: 'ethiopian', precision: 'age', age });
  }

  #recorded(column: ImportColumn, entered: EnteredDate): RecordedDate | Unknown {
    const problem = problemWith(entered);
    if (!problem) return recordDate(entered, this.#today);
    this.refuse(column, problem === 'age_out_of_range' ? 'age_wrong' : problem);
    return undefined;
  }

  /** What was typed, right or wrong. Undefined if the cell cannot be read, or is empty. */
  typed(column: ImportColumn): string | Unknown {
    const cell = this.#cells[column];
    return typeof cell === 'string' ? cell : undefined;
  }
}

/** Day, month and year, or less if no more is known. It need not exist. */
function dateIn(text: string, calendar: Calendar): EnteredDate | undefined {
  const parts = /^(?:(?:(\d{1,2})[/.-])?(\d{1,2})[/.-])?(\d{4})$/.exec(text);
  if (!parts) return undefined;
  const [day, month, year] = parts.slice(1).map(Number) as [number, number, number];
  if (parts[1]) return { calendar, precision: 'day', year, month, day };
  return parts[2]
    ? { calendar, precision: 'month', year, month }
    : { calendar, precision: 'year', year };
}
