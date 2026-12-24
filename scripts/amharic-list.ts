/**
 * Writes every text of the application in English and Amharic into one Excel file, for someone who
 * reads Amharic well but does not program: `npm run amharic-list`. A test fails while it is out of date.
 */
import { globSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import writeExcelFile, { type CellObject } from 'write-excel-file/node';

const repository = join(import.meta.dirname, '..');
export const LIST = 'docs/amharic-review.xlsx';

/** Which part of the application shows the texts of a file. */
const parts: Record<string, string> = {
  app: 'Every page: name of the school, menu and general messages',
  attendance: 'Attendance: Programs, Sessions, scanner, closing and corrections',
  attendanceReports: 'Reports: attendance',
  audit: 'Audit log',
  calendar: 'Dates everywhere, in both calendars',
  cards: 'Member Cards',
  duplicates: 'Question whether someone is on record already',
  editing: 'Changing a profile, and its change history',
  family: 'Profile: Family',
  followUp: 'Follow-up lists',
  home: 'Home',
  identity: 'Signing in, your account, and users',
  import: 'Import people',
  membership: 'Profile: Membership, forms and decisions',
  merging: 'Possible duplicates, and joining two records',
  people: 'Register of people, its search, and the profile',
  preferences: 'Choice of language and calendar',
  reports: 'Reports: members and the school',
  settings: 'Settings of the school',
  spiritual: 'Profile: Spiritual details',
};
/** What a group of texts is for, where a title does not say it. */
const uses: Record<string, string> = {
  audit: 'Name of an action in the audit log',
  records: 'Name of a kind of record in the audit log',
  fields: 'Name of a detail',
  values: 'Value of a detail',
  errors: 'Message when something is refused or fails',
};

type Texts = { [name: string]: string | Texts };

const textsOf = (language: string, file: string) =>
  JSON.parse(
    readFileSync(join(repository, 'packages/shared/locales', language, file), 'utf8'),
  ) as Texts;

/** `followUp` and `sign_in` as words. */
const words = (name: string) => {
  const spaced = name.replace(/([a-z])([A-Z0-9])/g, '$1 $2').replace(/_/g, ' ');
  return spaced[0]!.toUpperCase() + spaced.slice(1).toLowerCase();
};

function place(texts: Texts, names: string[]): string {
  const [group] = names;
  if (names.length === 1) return '';
  const title = (texts[group!] as Texts).title;
  return uses[group!] ?? (typeof title === 'string' ? title : words(group!));
}

/** A row for each text: its number, where it appears, the English, the Amharic and its address. */
export function rowsToReview(): string[][] {
  const files = globSync('*.json', { cwd: join(repository, 'packages/shared/locales/en') }).sort();
  const rows: string[][] = [];
  for (const file of files) {
    const namespace = basename(file, '.json');
    const part = parts[namespace];
    if (!part) throw new Error(`Say in scripts/amharic-list.ts where ${file} appears`);
    const [english, amharic] = [textsOf('en', file), textsOf('am', file)];
    const collect = (here: Texts, there: Texts, names: string[]) => {
      for (const [name, text] of Object.entries(here)) {
        const path = [...names, name];
        const other = there[name]!;
        if (typeof text !== 'string') collect(text, other as Texts, path);
        else {
          const address = `${namespace}:${path.join('.')}`;
          rows.push([part, place(english, path), text, other as string, address]);
        }
      }
    };
    collect(english, amharic, []);
  }
  return rows.map((row, index) => [String(index + 1), ...row]);
}

export const COLUMNS = [
  'No.',
  'Part of the system',
  'Where in it',
  'English',
  'Amharic (draft)',
  'Your correction',
  'Your remark',
  'Address (leave as it is)',
];

export const EXPLANATION = [
  'Amharic texts of the system, for review',
  'All of the Amharic in this file is a draft. It was not written by a fluent speaker, and no fluent speaker has checked it yet.',
  'Please read the sheet "Texts". Each row has one text of the system, with the English beside the Amharic.',
  'If the Amharic is right, leave the row as it is. If not, write the whole better text under "Your correction".',
  'Under "Your remark" you can ask a question, or say that you are not sure.',
  'Please change nothing in the other columns, and keep the rows. The last column tells the programmer where the text belongs.',
  'Something in double braces, such as {{name}} or {{count}}, is filled in by the system with a name, a number or a date. Keep it exactly so, in English letters, but put it wherever it belongs in the Amharic sentence.',
  'Something like $t(...) is replaced by another text of this list. Keep it as it is too.',
  'Many texts come twice in a row: the first is for one, the second for several.',
  'Words that matter most, because they come back everywhere: the names of the Categories, Statuses, Sections and roles. If you change one, please say so under "Your remark", so that it is changed everywhere.',
  'When you are done, send the file back. A programmer puts your corrections into the system.',
];

const cell = (value: string, style: Partial<CellObject> = {}): CellObject =>
  // As text, so that nothing is read as a number or a formula.
  ({ value, type: String, format: '@', wrap: true, alignVertical: 'top', ...style }) as CellObject;

export function amharicList(): Promise<Buffer> {
  const heading = { fontWeight: 'bold', backgroundColor: '#E7EFE9' } as const;
  return writeExcelFile([
    {
      sheet: 'Read this first',
      data: EXPLANATION.map((text, index) => [cell(text, index < 2 ? { fontWeight: 'bold' } : {})]),
      columns: [{ width: 100 }],
    },
    {
      sheet: 'Texts',
      data: [
        COLUMNS.map((name) => cell(name, heading)),
        ...rowsToReview().map(([number, part, where, english, amharic, address]) =>
          [number, part, where, english, amharic, '', '', address].map((value) =>
            value ? cell(value) : null,
          ),
        ),
      ],
      columns: [6, 28, 28, 50, 50, 50, 30, 34].map((width) => ({ width })),
      stickyRowsCount: 1,
    },
  ]).toBuffer();
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  writeFileSync(join(repository, LIST), await amharicList());
}
