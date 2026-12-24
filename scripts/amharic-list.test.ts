import { join } from 'node:path';
import readExcelFile from 'read-excel-file/node';
import { expect, test } from 'vitest';
import amharic from '../packages/shared/locales/am/people.json' with { type: 'json' };
import { COLUMNS, EXPLANATION, LIST, rowsToReview } from './amharic-list.ts';

const sheets = await readExcelFile(join(import.meta.dirname, '..', LIST));
const sheet = (name: string) =>
  sheets.find((one) => one.sheet === name)!.data.map((row) => row.map((cell) => cell ?? ''));

test('the list for the fluent reader is up to date. If not, run `npm run amharic-list`', () => {
  const rows = rowsToReview().map((row) => [...row.slice(0, 5), '', '', row[5]]);

  expect(sheet('Texts')).toEqual([COLUMNS, ...rows]);
  expect(sheet('Read this first').map(([text]) => text)).toEqual(EXPLANATION);
});

test('it has the English beside the Amharic, says where it appears, and that it is a draft', () => {
  expect(sheet('Texts')).toContainEqual([
    expect.stringMatching(/^\d+$/),
    'Register of people, its search, and the profile',
    'Search the register',
    'Search the register',
    amharic.search.title,
    '',
    '',
    'people:search.title',
  ]);
  expect(sheet('Read this first').flat().join(' ')).toContain(
    'All of the Amharic in this file is a draft',
  );
});
