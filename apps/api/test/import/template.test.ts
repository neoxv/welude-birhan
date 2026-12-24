import { ImportColumn } from '@wbssms/shared/import';
import { strFromU8, unzipSync } from 'fflate';
import readExcelFile from 'read-excel-file/node';
import { expect } from 'vitest';
import type { TestClient } from '../support/client.ts';
import {
  cellsOf,
  check,
  HANA_ROW,
  HEADINGS,
  letterOf,
  packed,
  partsOf,
  rowsOf,
} from '../support/spreadsheets.ts';
import { test } from '../support/test.ts';
import { signInWith } from '../support/users.ts';

/** Read with a library that had no part in making the file. */
async function sheetsOf(officer: TestClient) {
  const { status, body, headers } = await officer.get('/api/import/template');
  expect(status).toBe(200);
  expect(headers.get('content-disposition')).toBe('attachment; filename="import-template.xlsx"');
  const sheets = await readExcelFile(Buffer.from(body));
  return { file: body as Uint8Array, sheets };
}

test('the template explains each column in both languages, with the allowed values', async ({
  system,
}) => {
  const officer = await signInWith(system, { role: 'records_officer' });

  const { sheets } = await sheetsOf(officer);

  expect(sheets.map(({ sheet }) => sheet)).toEqual(['People', 'Explanations', 'Allowed values']);
  const [people, explanations, values] = sheets.map(({ data }) => data);
  expect(people![0]).toEqual(HEADINGS);
  const start = explanations!.findIndex(([name]) => name === 'Column') + 1;
  const explained = explanations!.slice(start);
  expect(explained.map(([name]) => name)).toEqual(HEADINGS);
  for (const [name, amharicName, need, amharicNeed, text, amharicText] of explained) {
    for (const english of [need, text]) expect(english, String(name)).toMatch(/[A-Za-z]/);
    for (const amharic of [amharicName, amharicNeed, amharicText]) {
      expect(amharic, String(name)).toMatch(/\p{Script=Ethiopic}/u);
    }
  }
  const allowed = (heading: string) => explained.find(([name]) => name === heading)![6];
  expect(allowed('Category')).toBe('Child; Candidate; Regular; Special Regular; Honorary');
  expect(allowed('Status')).toBe('Probation; Active; On Leave; Suspended; Terminated');
  expect(allowed('Bylaws accepted')).toBe('Yes; No');
  expect(values![0]).toContain('Section');
});

test('what an administrator adds is offered, and what is retired is not', async ({ system }) => {
  const administrator = await system.signInAsAdministrator();
  const officer = await signInWith(system, { role: 'records_officer' });
  const { lists } = (await administrator.get('/api/lists')).body;
  const driver = lists.occupations.find(({ name }: { name: string }) => name === 'Driver');
  await administrator.patch(`/api/lists/occupations/items/${driver.id}`, { retired: true });
  await administrator.post('/api/lists/occupations/items', { name: 'Potter' });

  const { sheets } = await sheetsOf(officer);

  const offered = sheets[2]!.data.flat();
  expect(offered).toContain('Potter');
  expect(offered).not.toContain('Driver');
});

test('its columns are text, and choices come from the list of allowed values', async ({
  system,
}) => {
  const officer = await signInWith(system, { role: 'records_officer' });

  const { file } = await sheetsOf(officer);

  const parts = unzipSync(file);
  const sheet = strFromU8(parts['xl/worksheets/sheet1.xml']!);
  const formats = [
    ...strFromU8(parts['xl/styles.xml']!).matchAll(/<cellXfs.*<\/cellXfs>/gs),
  ][0]![0];
  const styles = [...formats.matchAll(/<xf ([^>]*)>/g)].map(([, attributes]) => attributes);
  const columns = [...sheet.matchAll(/<col [^>]*style="(\d+)"[^>]*>/g)];
  expect(columns).toHaveLength(ImportColumn.options.length);
  // 49 is the format "Text" of every spreadsheet program.
  for (const [, style] of columns) expect(styles[Number(style)]).toContain('numFmtId="49"');
  const gender = letterOf(HEADINGS.indexOf('Gender'));
  expect(sheet).toMatch(new RegExp(`sqref="${gender}2:${gender}5002"`));
});

test('the template comes back empty, and with a person typed below the example', async ({
  system,
}) => {
  const officer = await signInWith(system, { role: 'records_officer' });
  const { file } = await sheetsOf(officer);

  const { status, body } = await officer.upload('/api/import/batches', file);
  expect([status, body.code]).toEqual([400, 'import.no_rows']);

  // What a spreadsheet program does when someone types into the next row.
  const parts = unzipSync(file);
  const path = 'xl/worksheets/sheet1.xml';
  const typed = partsOf({
    rows: [
      [],
      [],
      cellsOf(HANA_ROW).map((cell) => (typeof cell === 'string' ? { inline: cell } : cell)),
    ],
  })[path]!;
  const row = /<row r="3">.*?<\/row>/.exec(typed)![0];
  const filled = packed({
    ...parts,
    [path]: strFromU8(parts[path]!).replace('</sheetData>', () => `${row}</sheetData>`),
  });
  const batch = await check(officer, filled);
  expect(batch).toMatchObject({ exampleRows: [2], absentColumns: [], counts: { ready: 1 } });
  expect(await rowsOf(officer, batch.id)).toMatchObject([{ number: 3, name: 'Hana Dawit Alemu' }]);
});
