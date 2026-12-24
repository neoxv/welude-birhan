import type { IsoDate, ReadText, RecordedDate } from '@wbssms/shared/calendar';
import { fullName } from '@wbssms/shared/people';
import type { Language } from '@wbssms/shared/preferences';
import type { PersonOnDay } from '../people/index.ts';

/** Text stays text in every kind of file, and a number stays a number. Null leaves a cell empty. */
export type Cell = string | number | null;

export interface Column {
  label: string;
  /** In millimetres on paper. A table that is narrower than the page is stretched to fill it. */
  width: number;
}

export interface CountTable {
  title: string;
  columns: Column[];
  rows: Cell[][];
  /** Shown apart, below the others. */
  total: Cell[];
}

/**
 * A table that names people. Give the person, not the name: `ReportFiles` writes the name and the
 * Member Number in front of the cells, and so knows whom the file is about.
 */
export interface PeopleTable {
  columns: Column[];
  people: {
    /** As on the day of the report. */
    person: PersonOnDay;
    cells: Cell[];
    /** Whether a cell tells something in the group `personal_details`. */
    isDetailed?: boolean;
  }[];
}

export interface ReportContent {
  title: string;
  /** What the report is about, such as its day and its filters, as names with their values. */
  about: [name: string, value: Cell][];
  tables: (CountTable | PeopleTable)[];
  /** What stands in an empty table that is not about people. */
  empty?: string;
}

/** Writes in the language and the calendar of the user. */
export interface Writer {
  t: ReadText;
  showDate: (value: IsoDate | RecordedDate) => string;
}

/** A report as each kind of file has it: the people are rows like any others. A worker gets it. */
export interface Sheet {
  title: string;
  about: [name: string, value: Cell][];
  tables: { title?: string; columns: Column[]; rows: Cell[][]; total?: Cell[] }[];
  /** What stands in an empty table. */
  nobody: string;
  madeAt: Date;
  /** As the user reads it. */
  madeAtText: string;
  /** For what is in every file, such as the numbers of the pages. */
  language: Language;
}

export const sheetOf = (
  { title, about, tables, empty }: ReportContent,
  t: ReadText,
  made: Pick<Sheet, 'madeAt' | 'madeAtText' | 'language'>,
): Sheet => ({
  title,
  about,
  tables: tables.map((table) =>
    'people' in table
      ? {
          columns: [
            { label: t('people:fields.name', {}), width: 62 },
            { label: t('membership:fields.memberNumber', {}), width: 27 },
            ...table.columns,
          ],
          rows: table.people.map(({ person, cells }) => [
            fullName(person),
            person.memberNumber,
            ...cells,
          ]),
        }
      : table,
  ),
  nobody: empty ?? t('reports:list.nobody', {}),
  ...made,
});

/** `+251 91 123 4567`: a space keeps a spreadsheet from taking a phone for a number. */
export const shownPhone = (phone: string): string =>
  phone.replace(/^\+251(\d\d)(\d{3})(\d{4})$/, '+251 $1 $2 $3');
