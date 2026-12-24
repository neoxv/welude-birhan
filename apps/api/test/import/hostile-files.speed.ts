import { afterAll, beforeAll, expect, test } from 'vitest';
import type { TestClient } from '../support/client.ts';
import { changed, parts, SHEET, withRows } from '../support/hostile-files.ts';
import { check, packed } from '../support/spreadsheets.ts';
import { startTestSystem, type TestSystem } from '../support/system.ts';
import { signInWith } from '../support/users.ts';

/** Files that are made to keep the server busy. */

let system: TestSystem;
let officer: TestClient;
beforeAll(async () => {
  system = await startTestSystem();
  officer = await signInWith(system, { role: 'records_officer' });
});
afterAll(() => system.stop());

/** Each is small as a file. */
test.each<[what: string, code: string, file: () => Uint8Array]>([
  [
    'more columns than a spreadsheet can have',
    'damaged',
    () => withRows(`<row r="3">${'<c><v>1</v></c>'.repeat(1_000_000)}</row>`),
  ],
  ['a cell beyond the last column', 'damaged', () => withRows('<row r="3"><c r="XFE3"/></row>')],
  [
    'millions of cells',
    'too_large',
    () =>
      withRows(
        Array.from(
          { length: 60 },
          (_, index) => `<row r="${index + 3}">${'<c><v>1</v></c>'.repeat(16_000)}</row>`,
        ).join(''),
      ),
  ],
  [
    'one large sheet, used again and again',
    'too_large',
    () => {
      const made = parts();
      const sheet = made[SHEET]!.replace('<sheetData>', (tag) => `<x>${' '.repeat(9e6)}</x>${tag}`);
      const book = made['xl/workbook.xml']!.replace(/<sheet [^>]*>/, (one) => one.repeat(3_000));
      return packed({ ...made, [SHEET]: sheet, 'xl/workbook.xml': book });
    },
  ],
  [
    'merged cells without end',
    'too_large',
    () => {
      const merges = '<mergeCell ref="A1:XFD1048576"/>'.repeat(500_000);
      return changed(SHEET, '</worksheet>', `<mergeCells>${merges}</mergeCells></worksheet>`);
    },
  ],
])('%s are refused quickly, in few words', async (_what, code, file) => {
  const made = file();
  const other = await signInWith(system, { role: 'hr_officer' });

  const begun = performance.now();
  const answering = officer.upload('/api/import/batches', made);
  const asked = performance.now();
  expect((await other.get('/api/session')).status).toBe(200);
  const waited = performance.now() - asked;
  const { status, body } = await answering;

  expect([status, body.code]).toEqual([400, `import.${code}`]);
  expect(JSON.stringify(body).length).toBeLessThan(1_000);
  expect(performance.now() - begun).toBeLessThan(10_000);
  expect(waited).toBeLessThan(1_000);
});

test('a format that is a text without end does not hold up the reading', async () => {
  const styles = `<styleSheet><numFmts><numFmt numFmtId="200" formatCode="${'['.repeat(2e6)}"/></numFmts><cellXfs><xf numFmtId="200"/></cellXfs></styleSheet>`;
  const begun = performance.now();
  await check(officer, packed({ ...parts(), 'xl/styles.xml': styles }));
  expect(performance.now() - begun).toBeLessThan(5_000);
});
