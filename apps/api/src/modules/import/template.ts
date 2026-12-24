import { Inject, Injectable } from '@nestjs/common';
import dataValidation, {
  type DataValidationRule,
} from '@onparallel/write-excel-file-data-validation';
import { ImportColumn, MAX_IMPORT_ROWS } from '@wbssms/shared/import';
import writeExcelFile, { type Feature, type FileContent, type Sheet } from 'write-excel-file/node';
import { textsIn } from '../../platform/texts.ts';
import { RowChecks } from './row-checks.ts';
import { lettersOf } from './workbook.ts';

const english = textsIn('en');
const amharic = textsIn('am');

/** The heading by which a column is found again. */
export const headingOf = (column: ImportColumn): string =>
  english(`import:columns.${column}.name`, {});

/** A made-up child in the first row. A row with these last two names is never imported. */
export const EXAMPLE = {
  givenName: 'Abebe',
  fatherName: 'Example',
  grandfatherName: 'Example',
  birthDate: '14/05/2006',
  phone: '0911000000',
  guardianGivenName: 'Almaz',
  guardianFatherName: 'Example',
  guardianGrandfatherName: 'Example',
  guardianPhone: '0911000001',
  consentDate: '01/01/2019',
  yearJoined: '2015',
  oldPaperId: 'OLD-1',
} as const satisfies Partial<Record<ImportColumn, string>>;

/** Who needs which columns. The others may stay empty for everyone. */
const neededBy = {
  everyone: ['givenName', 'fatherName', 'grandfatherName', 'gender'],
  birth: ['birthDate', 'estimatedAge'],
  phone: ['phone', 'guardianPhone'],
  children: ['guardianGivenName', 'guardianFatherName', 'guardianGrandfatherName'],
  members: ['category', 'yearJoined'],
  regular: ['believerDeclared', 'bylawsAccepted'],
  honorary: ['honoraryDecision'],
} as const satisfies Record<string, readonly ImportColumn[]>;

const needOf = (column: ImportColumn): string => {
  const [need = 'nobody'] =
    Object.entries(neededBy).find(([, columns]) =>
      (columns as readonly ImportColumn[]).includes(column),
    ) ?? [];
  return `import:needs.${need}`;
};

const HEADING = { fontWeight: 'bold', wrap: true, backgroundColor: '#E7EFE9' } as const;
const WRAPPED = { wrap: true, alignVertical: 'top' } as const;
const heading = (key: string) => ({ value: english(key, {}), ...HEADING });
const both = (key: string) => [
  { value: english(key, {}), ...WRAPPED },
  { value: amharic(key, {}), ...WRAPPED },
];

/** Makes the spreadsheet that volunteers fill in, with what the lists offer today. */
@Injectable()
export class Templates {
  constructor(@Inject(RowChecks) private readonly checks: RowChecks) {}

  async make(): Promise<Buffer> {
    const offers = await this.checks.offers();
    const yesOrNo = ['yes', 'no'].map((answer) => ({
      english: english(`import:answers.${answer}`, {}),
      amharic: amharic(`import:answers.${answer}`, {}),
    }));
    const choices = new Map<ImportColumn, { english: string; amharic: string }[]>([
      ...Object.entries(offers).map(
        ([column, { names }]) => [column as ImportColumn, names] as const,
      ),
      ['completionVerified', yesOrNo],
      ['believerDeclared', yesOrNo],
      ['bylawsAccepted', yesOrNo],
    ]);
    const chosen = (column: ImportColumn, index = 0) => choices.get(column)![index]!.english;
    const example: Partial<Record<ImportColumn, string>> = {
      ...EXAMPLE,
      gender: chosen('gender', 1),
      guardianRelationship: chosen('guardianRelationship'),
      consentMethod: chosen('consentMethod'),
      category: chosen('category'),
      status: chosen('status', 1),
    };

    const columns = ImportColumn.options;
    const lists = columns.filter((column) => choices.has(column));
    const valuesSheet = english('import:template.values', {});
    const longest = Math.max(...[...choices.values()].map((names) => names.length));

    const people = {
      sheet: english('import:template.people', {}),
      data: [
        columns.map((column) => ({ value: headingOf(column), ...HEADING })),
        columns.map((column) => {
          const value = example[column];
          return value ? { value, format: '@' } : null;
        }),
      ],
      columns: columns.map(() => ({ width: 18 })),
      stickyRowsCount: 1,
      stickyColumnsCount: 3,
      dataValidation: lists
        // Several skills can be given, which no list in a spreadsheet allows.
        .filter((column) => column !== 'skills')
        .map((column): DataValidationRule => {
          const place = columns.indexOf(column) + 1;
          const letter = lettersOf(2 * lists.indexOf(column));
          const last = choices.get(column)!.length + 2;
          return {
            cellRange: {
              from: { row: 2, column: place },
              to: { row: MAX_IMPORT_ROWS + 2, column: place },
            },
            validation: {
              type: 'list',
              valuesRange: `'${valuesSheet}'!$${letter}$3:$${letter}$${last}`,
              errorTitle: headingOf(column),
              error: english('import:template.choose', {}),
            },
          };
        }),
    };
    const explanations: Sheet<FileContent> = {
      sheet: english('import:template.explanations', {}),
      data: [
        ...['one', 'dates', 'text', 'example', 'order'].map((rule) => both(`import:rules.${rule}`)),
        [],
        [
          heading('import:template.column'),
          { value: amharic('import:template.column', {}), ...HEADING },
          heading('import:template.neededBy'),
          { value: amharic('import:template.neededBy', {}), ...HEADING },
          heading('import:template.explanation'),
          { value: amharic('import:template.explanation', {}), ...HEADING },
          heading('import:template.values'),
        ],
        ...columns.map((column) => [
          ...both(`import:columns.${column}.name`),
          ...both(needOf(column)),
          ...both(`import:columns.${column}.hint`),
          {
            value: (choices.get(column) ?? []).map((name) => name.english).join('; '),
            ...WRAPPED,
          },
        ]),
      ],
      columns: [40, 40, 24, 24, 50, 50, 50].map((width) => ({ width })),
    };
    const values: Sheet<FileContent> = {
      sheet: valuesSheet,
      data: [
        lists.flatMap((column) => [{ value: headingOf(column), ...HEADING }, null]),
        lists.flatMap(() => [
          heading('import:template.english'),
          heading('import:template.amharic'),
        ]),
        ...Array.from({ length: longest }, (_, index) =>
          lists.flatMap((column) => {
            const name = choices.get(column)![index];
            return [name?.english ?? null, name?.amharic ?? null];
          }),
        ),
      ],
      columns: lists.flatMap(() => [{ width: 24 }, { width: 24 }]),
    };
    return writeExcelFile([people, explanations, values], {
      features: [dataValidation, textColumns],
    }).toBuffer();
  }
}

/**
 * Makes whole columns of the first sheet text, as its second row is. Otherwise Excel turns a phone
 * into a number and a date into one of the Gregorian calendar as soon as someone types it.
 */
const textColumns: Feature<FileContent | string> = {
  files: {
    transform: {
      'xl/worksheets/sheet{id}.xml': {
        transform: (xml, _sheet, { sheetIndex }) => {
          const style = sheetIndex === 0 && /<c r="A2" s="(\d+)"/.exec(xml)?.[1];
          return style ? xml.replace(/<col /g, `<col style="${style}" `) : xml;
        },
      },
    },
  },
};
