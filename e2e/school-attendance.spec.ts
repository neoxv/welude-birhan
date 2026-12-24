import { readWorkbook } from '../apps/api/test/support/reports.ts';
import { daysAfter } from '../packages/shared/src/calendar.ts';
import { save, send, threeSundays } from './support/sundays.ts';
import { expect, expectAccessible, openMenu, test } from './support/test.ts';
import { signInAs } from './support/users.ts';

// A month that is stored stays, and no attendance in it can be corrected or entered afterwards. So
// what stores months does not share its system with the other tests.
test.use({ ownSystem: 'months are stored' });

test('an Auditor sees months without names, once nothing in them can change', async ({
  page,
  system,
}, { project }) => {
  const { aaliyah, program } = await threeSundays(page, system);
  // A month that is stored stays, so each kind of screen has one of its own.
  const last =
    project.name === 'phone'
      ? { sunday: '2027-07-04', month: '1 Sene 2019 E.C. to 30 Sene 2019 E.C.' }
      : { sunday: '2027-06-06', month: '1 Ginbot 2019 E.C. to 30 Ginbot 2019 E.C.' };
  await system.setClock(`${last.sunday}T05:50:00Z`);
  await signInAs(page, 'hr_officer');
  const { items: programs } = await (await page.request.get('/api/attendance/programs')).json();
  const { items: created } = await send(page, '/attendance/sessions', {
    programId: programs.find(({ name }: { name: string }) => name === program).id,
    ...{ date: last.sunday, time: '09:00', location: 'Hall 2' },
  });
  await send(page, `/attendance/sessions/${created[0].id}/open`);
  await system.setClock(`${last.sunday}T08:00:00Z`);
  await send(page, `/attendance/sessions/${created[0].id}/close`);
  await page.request.delete('/api/session');
  // The month is over, but the Session can still be corrected.
  await system.setClock(`${daysAfter(last.sunday, 5)}T09:00:00Z`);
  await system.runDailyJobs();
  await signInAs(page, 'auditor');
  await (await openMenu(page)).getByRole('link', { name: 'Reports' }).click();
  await expect(page.getByRole('link', { name: 'Attendance', exact: true })).toHaveCount(0);
  await page.getByRole('link', { name: 'Attendance of the school' }).click();
  const table = page.getByRole('table', { name: 'Attendance of the school' });
  await expect(table.getByRole('columnheader')).toHaveText([
    ...['Month', 'Sessions', 'Came', 'Did not come', 'Came as a guest'],
  ]);
  const row = (name: string) => table.getByRole('rowheader', { name, exact: true });
  await expect(row('1 Tahsas 2019 E.C. to 30 Tahsas 2019 E.C.')).toBeVisible();
  await expect(row('Total')).toBeVisible();
  await expect(page.getByText(/closed later is not included/)).toBeVisible();
  const waiting = page.getByRole('listitem').filter({ hasText: last.month });
  await expect(waiting).toBeVisible();
  await expect(row(last.month)).toHaveCount(0);
  await expect(page.getByText(aaliyah.name)).toHaveCount(0);
  await expectAccessible(page);
  const { name, file } = await save(page, 'The summary as Excel');
  expect(name).toBe(`school-attendance-${daysAfter(last.sunday, 5)}.xlsx`);
  expect(JSON.stringify(await readWorkbook(file))).not.toContain(aaliyah.name);

  await system.setClock(`${daysAfter(last.sunday, 8)}T09:00:00Z`);
  await system.runDailyJobs();
  await page.reload();
  await expect(row(last.month)).toBeVisible();
  await expect(waiting).toHaveCount(0);

  await page.getByLabel('Year').fill('2020');
  await page.getByRole('button', { name: 'Show this year' }).click();
  await expect(page.getByText('A report is about today or a day in the past.')).toBeVisible();
  await page.goto('/reports/attendance');
  await expect(page.getByRole('table')).toHaveCount(0);
});
