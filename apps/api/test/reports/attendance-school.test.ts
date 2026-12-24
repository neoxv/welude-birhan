import type { SchoolAttendance } from '@wbssms/shared/attendance-reports';
import { expect } from 'vitest';
import { correct, createProgram } from '../support/attendance.ts';
import { hold } from '../support/attendance-reports.ts';
import type { TestClient } from '../support/client.ts';
import { leave, record, signInAsHrHead } from '../support/decisions.ts';
import { HONORARY_FORM, PERMANENT_FORM, registerMember } from '../support/membership.ts';
import { bornOn, register, YONAS } from '../support/people.ts';
import { inflated, readWorkbook, saved } from '../support/reports.ts';
import { ADULTS } from '../support/settings.ts';
import type { TestSystem } from '../support/system.ts';
import { test } from '../support/test.ts';
import { signInWith, YOUTH } from '../support/users.ts';

/** What whoever may not see names is told, such as an Auditor. */

const totals = async (browser: TestClient, year = 2019) =>
  (await browser.get(`/api/reports/school/attendance?year=${year}`)).body as SchoolAttendance;
/** `[sessions, came, didNotCome, visits]` of the month that begins on this day. */
const month = ({ months }: SchoolAttendance, from: string) => {
  const found = months.find((one) => one.from === from);
  return found && [found.sessions, found.came, found.didNotCome, found.visits];
};
const TAHSAS = '2026-12-10';
const TIR = '2027-01-09';

/** Ten in Youth, of whom one is On Leave, and a guest. Two in Adults: the HR Head and Dawit. */
async function school(system: TestSystem) {
  const officer = await signInWith(system, { role: 'hr_officer' });
  const youth: string[] = [];
  for (let count = 0; count < 9; count += 1) youth.push(await register(officer, YONAS));
  const away = (await registerMember(officer, YONAS, PERMANENT_FORM)).id;
  const guest = (await registerMember(officer, YONAS, HONORARY_FORM)).id;
  const dawit = await register(officer, { ...bornOn(YONAS, '1980-01-01'), givenName: 'Dawit' });
  await record(await signInAsHrHead(system), away, leave('2026-12-20'));
  const lesson = await createProgram(system, 'Youth', [YOUTH]);
  const adults = await createProgram(system, 'Adults', [ADULTS]);
  return { officer, youth, guest, dawit, lesson, adults };
}

test('totals by month: who came, and one number for who did not', async ({ system }) => {
  const { officer, youth, guest, dawit, lesson, adults } = await school(system);
  await hold(system, officer, lesson, '2026-12-20', {
    ...{ present: [...youth.slice(0, 5), guest], late: [youth[5]!] },
  });
  await hold(system, officer, lesson, '2026-12-27', { present: youth });
  await hold(system, officer, adults, '2027-01-10', { present: [dawit] });
  system.clock.set('2027-02-20T09:00:00Z');
  const auditor = await signInWith(system, { role: 'auditor' });

  const answer = await totals(auditor);
  // 6 and 9 came; 4 and 1 did not, of whom one was On Leave both times.
  expect(month(answer, TAHSAS)).toEqual([2, 15, 5, 1]);
  // So few were expected in Tir that the number would tell of them.
  expect(month(answer, TIR)).toEqual([1, 1, null, 0]);
  expect(JSON.stringify(answer)).not.toMatch(/excused|absent|rate|person|name/i);

  const { file } = await saved(auditor, 'school/attendance', { year: 2019, format: 'xlsx' });
  const [sheet] = await readWorkbook(file);
  expect(sheet!.rows).toEqual([
    ['Month', 'Sessions', 'Came', 'Did not come', 'Came as a guest'],
    ['1 Meskerem 2019 E.C. to 30 Meskerem 2019 E.C.', 0, 0, 'Too few people', 0],
    ['1 Tikimt 2019 E.C. to 30 Tikimt 2019 E.C.', 0, 0, 'Too few people', 0],
    ['1 Hidar 2019 E.C. to 30 Hidar 2019 E.C.', 0, 0, 'Too few people', 0],
    ['1 Tahsas 2019 E.C. to 30 Tahsas 2019 E.C.', 2, 15, 5, 1],
    ['1 Tir 2019 E.C. to 30 Tir 2019 E.C.', 1, 1, 'Too few people', 0],
    ['Total', 3, 16, 5, 1],
  ]);
  expect(inflated(file)).not.toMatch(/Dawit|Yonas/);
});

test('a month counts once it is over, and a Session once it is locked', async ({ system }) => {
  const { officer, youth, lesson } = await school(system);
  await hold(system, officer, lesson, '2026-12-20', { present: youth });
  const last = await hold(system, officer, lesson, '2027-01-08', { present: youth });
  const at = async (now: string) => {
    system.clock.set(now);
    return totals(await signInWith(system, { role: 'auditor' }));
  };

  // The last moment of 30 Tahsas.
  expect(month(await at('2027-01-08T20:59:00Z'), TAHSAS)).toBeUndefined();
  expect(month(await at('2027-01-08T21:00:00Z'), TAHSAS)).toEqual([1, 9, 1, 0]);
  // The log says whose record was corrected. The totals do not say what it was before.
  const corrector = await signInWith(system, { role: 'hr_officer' });
  expect((await correct(corrector, last, youth[0]!, 'absent')).status).toBe(204);
  expect(month(await at('2027-01-15T20:59:00Z'), TAHSAS)).toEqual([1, 9, 1, 0]);
  expect(month(await at('2027-01-15T21:00:00Z'), TAHSAS)).toEqual([2, 17, 3, 0]);
});

test('nothing can be asked for but a year, and its last month has the days of Pagume', async ({
  system,
}) => {
  const auditor = await signInWith(system, { role: 'auditor' });
  for (const more of [`sectionId=${YOUTH}`, 'from=2026-12-20', 'month=4', 'missedInARow=2']) {
    const { status } = await auditor.get(`/api/reports/school/attendance?year=2019&${more}`);
    expect(status, more).toBe(400);
  }
  const { months } = await totals(auditor, 2018);
  expect(months).toHaveLength(12);
  expect(months.at(-1)).toMatchObject({ from: '2026-08-07', to: '2026-09-10' });
  expect((await totals(auditor, 2030)).months).toEqual([]);
});
