import amharicPreferences from '../packages/shared/locales/am/preferences.json' with { type: 'json' };
import amharic from '../packages/shared/locales/am/attendance.json' with { type: 'json' };
import { expect, expectAccessible, openMenu, type Page, test, uniqueName } from './support/test.ts';
import { signInAs } from './support/users.ts';

const TEN = '2016-10-01';
const NINETEEN = '2007-09-12';

interface Learner {
  id: string;
  name: string;
}

/** Registers a Learner of 10 or 19 years with a request, as the pages for it have their own tests. */
async function register(page: Page, givenName: string, birthDate: string): Promise<Learner> {
  const letters = [...crypto.randomUUID().slice(0, 8)].map((digit) =>
    String.fromCharCode(97 + Number.parseInt(digit, 16)),
  );
  const fatherName = `T${letters.join('')}`;
  const response = await page.request.post('/api/people', {
    data: {
      givenName,
      fatherName,
      grandfatherName: 'Bekele',
      personal: { gender: 'female', birthDate: { date: birthDate, precision: 'day' } },
      contact: { phones: ['0911 23 45 67'] },
      // Someone under 18 needs a guardian.
      ...(birthDate === TEN && {
        family: {
          guardian: {
            relative: {
              kind: 'new',
              givenName: 'Sara',
              fatherName,
              grandfatherName: 'Wolde',
              phones: ['0933 00 00 01'],
            },
          },
        },
      }),
    },
  });
  expect(response.status()).toBe(201);
  const { id } = await response.json();
  return { id, name: `${givenName} ${fatherName} Bekele` };
}

test('from a new Program to a Session that fills up', async ({ page, browser, system }) => {
  await system.setClock('2026-12-20T05:50:00Z');
  const program = uniqueName('Bible study');
  await signInAs(page, 'hr_officer');
  const { id, name: hana } = await register(page, 'Hana', TEN);
  const { name: yonas } = await register(page, 'Yonas', NINETEEN);
  const form = await page.request.post(`/api/people/${id}/forms`, { data: { type: 'child' } });
  const { memberNumber } = await form.json();

  // An HR Officer creates the Program.
  await (await openMenu(page)).getByRole('link', { name: 'Programs' }).click();
  await page.getByRole('radio', { name: 'For chosen Sections' }).click();
  await page.getByRole('button', { name: 'Create the Program' }).click();
  await expect(page.getByLabel('Name', { exact: true })).toBeFocused();
  await expect(page.getByText('Choose at least one Section')).toBeVisible();
  await expectAccessible(page);
  await page.getByLabel('Name', { exact: true }).fill(program);
  await page.getByRole('checkbox', { name: 'Youth' }).check();
  await page.getByRole('button', { name: 'Create the Program' }).click();
  await expect(page.getByRole('status')).toHaveText(`${program} is created.`);
  await expect(page.getByRole('row', { name: new RegExp(program) })).toContainText('Youth');
  await expectAccessible(page);

  // An Attendance Operator sets up a series, on another device.
  const context = await browser.newContext({ baseURL: system.url });
  const operator = await context.newPage();
  await signInAs(operator, 'attendance_operator');
  const menu = await openMenu(operator);
  await expect(menu.getByRole('listitem')).toHaveText(['Home', 'Sessions']);
  await menu.getByRole('link', { name: 'Sessions' }).click();
  await operator.getByRole('link', { name: 'Set up Sessions' }).click();
  await operator.getByRole('radio', { name: 'Every week' }).click();
  await operator.getByRole('button', { name: 'Set up' }).click();
  await expect(operator.getByLabel('Program')).toBeFocused();
  await expect(operator.getByLabel('Time')).toHaveAccessibleDescription(/Enter the time/);
  await expectAccessible(operator);
  await operator.getByLabel('Program').selectOption(program);
  await operator.getByLabel('Time').fill('09:00');
  await operator.getByLabel('Place').fill('Main hall');
  await operator.getByRole('button', { name: 'Set up' }).click();
  const last = operator.getByRole('group', { name: 'Last day' });
  await expect(last.getByLabel('Day', { exact: true })).toBeFocused();
  // Three Sundays: 11, 18 and 25 Tahsas.
  await last.getByLabel('Day', { exact: true }).fill('25');
  await last.getByLabel('Month').selectOption('4 – Tahsas');
  await last.getByLabel('Year').fill('2019');
  await operator.getByRole('button', { name: 'Set up' }).click();
  await expect(operator.getByRole('status').first()).toHaveText('3 Sessions are set up.');
  await operator.getByLabel('Program').selectOption(program);
  await expect(operator.getByRole('row', { name: new RegExp(program) })).toHaveText(
    /11 Tahsas 2019 E\.C\., 09:00.*Main hall.*Scheduled.*0/,
  );
  await expectAccessible(operator);
  await operator.getByRole('link', { name: 'Next week', exact: true }).click();
  await expect(operator.getByRole('row', { name: new RegExp(program) })).toContainText(
    '18 Tahsas 2019 E.C., 09:00',
  );
  await operator.getByRole('link', { name: 'Previous week' }).click();

  // The names appear when the Session opens.
  await operator.getByRole('link', { name: '11 Tahsas 2019 E.C., 09:00' }).click();
  const main = operator.getByRole('main');
  await expect(operator.getByRole('heading', { name: program })).toBeVisible();
  await expect(main).toContainText('You see the names only while attendance is being taken.');
  await expect(operator.getByLabel('Name', { exact: true })).toHaveCount(0);
  await expectAccessible(operator);
  await operator.getByRole('button', { name: 'Open the Session' }).click();
  await expect(operator.getByRole('table', { name: 'Not here yet' })).toContainText(yonas);
  await expect(operator.getByRole('table', { name: 'Not here yet' })).not.toContainText(hana);

  // The HR Officer watches the same Session.
  const { pathname } = new URL(operator.url());
  await page.goto(pathname);
  await expect(page.getByRole('main')).toContainText('Nobody has been checked in.');

  const search = operator.getByLabel('Name', { exact: true });
  await search.fill('x y');
  await operator.getByRole('button', { name: 'Search' }).click();
  await expect(search).toHaveAccessibleDescription(/Enter at least 2 letters of one of the names/);
  await search.fill(yonas.split(' ')[1]!.toLowerCase());
  await search.press('Enter');
  await expect(main).toContainText('1 person found.');
  await expectAccessible(operator);
  await operator.getByRole('button', { name: yonas }).click();
  await expect(
    operator.getByRole('heading', { name: `Why is ${yonas} checked in without a card?` }),
  ).toBeFocused();
  await expectAccessible(operator);
  await operator.getByRole('button', { name: 'Forgot the card' }).click();
  await expect(main).toContainText(`${yonas}: Present, 11 Tahsas 2019 E.C., 08:50`);
  await expect(search).toBeFocused();
  await expect(search).toHaveValue('');
  await expect(operator.getByRole('table', { name: 'Here', exact: true })).toContainText(yonas);
  await expect(operator.getByRole('table', { name: 'Not here yet' }).getByText(yonas)).toHaveCount(
    0,
  );

  // Without loading the page again.
  const here = page.getByRole('table', { name: 'Here', exact: true });
  await expect(here).toContainText(yonas, { timeout: 15_000 });
  await expect(here).toContainText('Present, 11 Tahsas 2019 E.C., 08:50');
  await expect(here).toContainText('By name: Forgot the card');
  await expectAccessible(page);

  // Someone else late, who is not on the Roster, and then a second time.
  await system.setClock('2026-12-20T06:16:00Z');
  for (const said of [
    `${hana}: Late, 11 Tahsas 2019 E.C., 09:16`,
    `${hana} was already recorded on 11 Tahsas 2019 E.C., 09:16 and is not counted again.`,
  ]) {
    await search.fill(hana.split(' ')[1]!);
    await search.press('Enter');
    await operator.getByRole('button', { name: hana }).filter({ hasText: memberNumber }).click();
    await operator.getByRole('button', { name: 'Has no card yet' }).click();
    await expect(main).toContainText(said);
    await system.setClock('2026-12-20T06:20:00Z');
  }
  const came = operator.getByRole('table', { name: 'Here', exact: true });
  await expect(came.getByRole('row')).toHaveCount(3);
  await expect(came.getByRole('row', { name: hana })).toContainText(memberNumber);
  await expect(came.getByRole('row', { name: yonas })).toContainText('Learner');
  await context.close();
});

test('a Session says when attendance can be taken, and offers it only then', async ({
  page,
  system,
}) => {
  // The night vigil begins at 22:00.
  await system.setClock('2026-12-20T15:59:00Z');
  await signInAs(page, 'hr_officer');
  const { name } = await register(page, 'Yonas', NINETEEN);
  const program = await page.request.post('/api/attendance/programs', {
    data: { name: uniqueName('Vigil'), sectionIds: null },
  });
  const sessions = await page.request.post('/api/attendance/sessions', {
    data: {
      programId: (await program.json()).id,
      date: '2026-12-20',
      time: '22:00',
      location: 'Church',
    },
  });
  const { id } = (await sessions.json()).items[0];
  await page.context().clearCookies();
  await signInAs(page, 'attendance_operator');
  await page.goto(`/attendance/sessions/${id}`);
  const main = page.getByRole('main');
  const open = page.getByRole('button', { name: 'Open the Session' });

  await expect(main).toContainText(
    'The Session can be opened from 11 Tahsas 2019 E.C., 19:00 until 12 Tahsas 2019 E.C., 10:00.',
  );
  await expect(open).toHaveCount(0);
  await expectAccessible(page);

  // Without loading the page again.
  await system.setClock('2026-12-20T16:00:00Z');
  await open.click({ timeout: 15_000 });
  const search = page.getByLabel('Name', { exact: true });
  // After midnight, so the day matters.
  await system.setClock('2026-12-20T21:30:00Z');
  await search.fill(name.split(' ')[1]!);
  await search.press('Enter');
  await page.getByRole('button', { name }).click();
  await page.getByRole('button', { name: 'Forgot the card' }).click();
  const here = page.getByRole('table', { name: 'Here', exact: true });
  await expect(here).toContainText('Late, 12 Tahsas 2019 E.C., 00:30');

  await system.setClock('2026-12-21T07:00:01Z');
  await expect(main).toContainText('Attendance could be taken until 12 Tahsas 2019 E.C., 10:00.', {
    timeout: 15_000,
  });
  await expect(search).toHaveCount(0);
  await expect(main).toContainText('You see the names only while attendance is being taken.');
  await expect(main).not.toContainText(name);
  await expectAccessible(page);
});

test('a Section Head sees and sets up only Sessions of the own Section', async ({
  page,
  system,
}) => {
  await system.setClock('2026-12-20T05:50:00Z');
  await signInAs(page, 'hr_officer');
  const [own, other] = [uniqueName('Stories'), uniqueName('Liturgy')];
  const { items } = await (await page.request.get('/api/sections')).json();
  const children = items.find(({ name }: { name: string }) => name === 'Children').id;
  for (const [name, sectionIds] of [
    [own, [children]],
    [other, null],
  ]) {
    const program = await page.request.post('/api/attendance/programs', {
      data: { name, sectionIds },
    });
    await page.request.post('/api/attendance/sessions', {
      data: {
        programId: (await program.json()).id,
        date: '2026-12-20',
        time: '09:00',
        location: 'Main hall',
      },
    });
  }
  await page.context().clearCookies();
  await signInAs(page, 'section_head', 'Children');

  await (await openMenu(page)).getByRole('link', { name: 'Sessions' }).click();

  await expect(page.getByRole('row', { name: new RegExp(own) })).toBeVisible();
  await expect(page.getByRole('row', { name: new RegExp(other) })).toHaveCount(0);
  await page.getByRole('link', { name: 'Set up Sessions' }).click();
  await expect(page.getByLabel('Program').getByRole('option', { name: own })).toHaveCount(1);
  await expect(page.getByLabel('Program').getByRole('option', { name: other })).toHaveCount(0);
  await page.goto('/attendance/programs');
  await expect(page.getByRole('heading', { name: 'No access' })).toBeVisible();
});

test('a Session left open is closed, corrected and locked', async ({ page, system }) => {
  await system.setClock('2026-12-20T05:50:00Z');
  await signInAs(page, 'hr_officer');
  const { id: abelId, name: abel } = await register(page, 'Abel', NINETEEN);
  const { name: yonas } = await register(page, 'Yonas', NINETEEN);
  const { name: hana } = await register(page, 'Hana', TEN);
  const { items } = await (await page.request.get('/api/sections')).json();
  const youth = items.find(({ name }: { name: string }) => name === 'Youth').id;
  const name = uniqueName('Bible study');
  const program = await page.request.post('/api/attendance/programs', {
    data: { name, sectionIds: [youth] },
  });
  const sessions = await page.request.post('/api/attendance/sessions', {
    data: {
      programId: (await program.json()).id,
      date: '2026-12-20',
      time: '09:00',
      location: 'Main hall',
      weeklyUntil: '2026-12-27',
    },
  });
  const [{ id }, { id: next }] = (await sessions.json()).items;
  await page.request.post(`/api/attendance/sessions/${id}/open`);
  const checkIn = await page.request.post(`/api/attendance/sessions/${id}/check-ins`, {
    data: { personId: abelId, reason: 'forgotten' },
  });
  expect(checkIn.status()).toBe(200);
  await page.context().clearCookies();

  // An operator finds it a week later, on a page that shows another week. It is the evening of the
  // last day on which it can be corrected, which counts from the day of the Session.
  await system.setClock('2026-12-27T19:00:00Z');
  await signInAs(page, 'attendance_operator');
  await (await openMenu(page)).getByRole('link', { name: 'Sessions' }).click();
  const leftOpen = page.getByRole('region', { name: 'Left open' });
  await expect(leftOpen).toContainText(`${name}, 11 Tahsas 2019 E.C., 09:00`);
  await expectAccessible(page);
  await leftOpen.getByRole('link', { name }).click();
  const main = page.getByRole('main');
  await expect(main).toContainText('Close it, so that whoever did not come is recorded.');
  await page.getByRole('button', { name: 'Close the Session' }).click();
  await expect(page.getByRole('heading', { name: 'Close this Session?' })).toBeFocused();
  await expect(main).toContainText('become Absent, or Excused if they were On Leave that day.');
  await expectAccessible(page);
  await page.getByRole('button', { name: 'Close it' }).click();
  const closed = page.getByText('Closed on 18 Tahsas 2019 E.C., 22:00.');
  await expect(closed).toContainText('until the end of 18 Tahsas 2019 E.C.');
  await expect(closed).toBeFocused();
  await expect(main).toContainText('You see the names only while attendance is being taken.');
  await expect(main).not.toContainText(abel);
  await expect(main).not.toContainText('Nobody');
  // One number, because Excused would tell who is On Leave.
  const counts = page.getByLabel('How many have come');
  await expect(counts).toContainText('Did not come');
  await expect(counts).not.toContainText(/Excused|Absent/);
  await expect(page.getByText('Add someone who came')).toHaveCount(0);
  await expectAccessible(page);

  // The other one was never opened, which only an HR Officer can still do something about.
  await page.goto('/attendance/sessions?week=2026-12-21');
  await expect(page.getByRole('row', { name: new RegExp(name) })).toContainText('Not opened');
  await expect(leftOpen.getByRole('link', { name })).toHaveCount(0);
  await page.goto(`/attendance/sessions/${next}`);
  await expect(main).toContainText('an HR Officer can enter who came');
  await expect(page.getByText('Enter the attendance later')).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Close the Session' })).toHaveCount(0);

  // An HR Officer corrects what was missed.
  await page.context().clearCookies();
  await signInAs(page, 'hr_officer');
  await page.goto(`/attendance/sessions/${id}`);
  const missing = page.getByRole('table', { name: 'Did not come' });
  const here = page.getByRole('table', { name: 'Here', exact: true });
  await expect(here.getByRole('row', { name: abel })).toContainText('11 Tahsas 2019 E.C., 08:50');
  await expect(missing.getByRole('row', { name: yonas })).toContainText('Absent');
  await expect(counts).toContainText('Excused');
  await expect(counts).toContainText('Absent');
  await expectAccessible(page);
  await page.getByRole('button', { name: `Correct ${yonas}` }).click();
  await expect(page.getByRole('heading', { name: `Correct ${yonas}` })).toBeFocused();
  await page.getByRole('button', { name: 'Save the correction' }).click();
  const form = page.getByRole('region', { name: 'Correct', exact: true });
  await expect(form.getByLabel('What is right')).toBeFocused();
  await expect(form.getByLabel('Why it is corrected')).toHaveAccessibleDescription(/Say why/);
  await expect(form.getByLabel('What is right').getByRole('option')).toHaveText([
    'Choose',
    'Present',
    'Late',
  ]);
  await expectAccessible(page);
  await form.getByLabel('What is right').selectOption('Present');
  await form.getByLabel('Why it is corrected').fill('On the paper list');
  await page.getByRole('button', { name: 'Save the correction' }).click();
  await expect(main).toContainText('The correction is saved.');
  const corrected = here.getByRole('row', { name: yonas });
  await expect(corrected).toContainText('Present (corrected)');
  await expect(corrected).toContainText('Absent, corrected to Present: On the paper list');
  await expect(missing.getByText(yonas)).toHaveCount(0);

  // Someone came whom nobody expected.
  const add = page.getByRole('group').filter({ hasText: 'Add someone who came' });
  await add.getByText('Add someone who came').click();
  await add.getByLabel('Find by name').fill(hana.split(' ')[1]!);
  await page.getByRole('button', { name: 'Search' }).click();
  await page.getByRole('radio', { name: hana }).check();
  await add.getByLabel('What is right').selectOption('Late');
  await add.getByLabel('Why it is corrected').fill('Came with her brother');
  await expectAccessible(page);
  await page.getByRole('button', { name: 'Add them' }).click();
  await expect(here.getByRole('row', { name: hana })).toContainText('Late (corrected)');
  await expectAccessible(page);

  // Midnight at the school.
  await system.setClock('2026-12-27T21:00:00Z');
  await page.goto(`/attendance/sessions/${id}`);
  await expect(main).toContainText('and is now locked.');
  await expect(corrected).toContainText('On the paper list');
  await expect(page.getByRole('button', { name: /Correct/ })).toHaveCount(0);
  await expect(page.getByText('Add someone who came')).toHaveCount(0);
  await page.goto('/attendance/sessions?week=2026-12-14&state=locked');
  await expect(page.getByRole('row', { name: new RegExp(name) })).toContainText('Locked');
});

test('check-in speaks Amharic', async ({ page, system }) => {
  await system.setClock('2026-12-20T05:50:00Z');
  await signInAs(page, 'hr_officer');
  const { name } = await register(page, 'Abel', NINETEEN);
  const program = await page.request.post('/api/attendance/programs', {
    data: { name: uniqueName('Liturgy'), sectionIds: null },
  });
  const sessions = await page.request.post('/api/attendance/sessions', {
    data: {
      programId: (await program.json()).id,
      date: '2026-12-20',
      time: '09:00',
      location: 'Main hall',
    },
  });
  const { id } = (await sessions.json()).items[0];
  await page.goto(`/attendance/sessions/${id}`);
  await openMenu(page);
  await page.getByRole('radio', { name: amharicPreferences.languageName }).click();
  // The language changes once it is saved. A new page before that would still be in English.
  await expect(page.locator('html')).toHaveAttribute('lang', 'am');
  await page.goto(`/attendance/sessions/${id}`);

  await page.getByRole('button', { name: amharic.session.open }).click();
  await page.getByLabel(amharic.fields.name, { exact: true }).fill(name.split(' ')[1]!);
  await page.getByRole('button', { name: amharic.checkIn.search }).click();
  await page.getByRole('button', { name }).click();
  await page.getByRole('button', { name: amharic.reasons.lost }).click();

  const here = page.getByRole('table', { name: amharic.session.here, exact: true });
  await expect(here).toContainText(name);
  await expect(here).toContainText(amharic.statuses.present);
  await expectAccessible(page);
  await system.setClock('2026-12-20T06:30:00Z');
  await page.getByRole('button', { name: amharic.closing.start }).click();
  await expect(page.getByRole('main')).toContainText(amharic.closing.nobodyExpected);
  await page.getByRole('button', { name: amharic.closing.submit, exact: true }).click();
  await page.getByRole('button', { name: amharic.corrections.start }).click();
  await expect(page.getByRole('region').getByLabel(amharic.corrections.status)).toContainText(
    amharic.corrections.notThere,
  );
  await expectAccessible(page);
  await page.goto('/attendance/sessions/new');
  await expect(page.getByRole('heading', { name: amharic.sessions.add })).toBeVisible();
  await expectAccessible(page);
});

test('an HR Officer enters a Session that nobody opened from a paper list', async ({
  page,
  system,
}) => {
  await system.setClock('2026-12-20T09:00:00Z');
  const name = uniqueName('Choir');
  await signInAs(page, 'hr_officer');
  const { name: abel } = await register(page, 'Abel', NINETEEN);
  const { name: yonas } = await register(page, 'Yonas', NINETEEN);
  const { items } = await (await page.request.get('/api/sections')).json();
  const youth = items.find((section: { name: string }) => section.name === 'Youth');
  const program = await page.request.post('/api/attendance/programs', {
    data: { name, sectionIds: [youth.id] },
  });
  const created = await page.request.post('/api/attendance/sessions', {
    data: {
      ...{ programId: (await program.json()).id, date: '2026-12-20', time: '09:00' },
      location: 'Main hall',
    },
  });
  const [{ id }] = (await created.json()).items;

  await system.setClock('2026-12-22T09:00:00Z');
  await page.goto(`/attendance/sessions/${id}`);
  const main = page.getByRole('main');
  await expect(main).toContainText('Until the end of 18 Tahsas 2019 E.C., an HR Officer can enter');
  await page.getByText('Enter the attendance later').click();
  await page.getByRole('button', { name: 'Begin' }).click();
  await expect(page.getByLabel('Why it is entered later')).toBeFocused();
  await expectAccessible(page);
  await page.getByLabel('Why it is entered later').fill('The power was cut');
  await page.getByRole('button', { name: 'Begin' }).click();
  await expect(main).toContainText(
    /Entered later by .+, since 13 Tahsas 2019 E\.C\., 12:00: The power was cut/,
  );

  const list = page.getByRole('region', { name: 'Enter from the paper list' });
  await list.getByLabel('Name').fill(abel);
  await list.getByRole('button', { name: 'Search' }).click();
  await list.getByRole('button', { name: abel }).click();
  await expect(page.getByRole('heading', { name: `How did ${abel} come?` })).toBeFocused();
  await expectAccessible(page);
  await list.getByRole('button', { name: 'Late', exact: true }).click();
  await expect(list).toContainText(`${abel}: Late`);
  await expect(page.getByRole('table', { name: 'Here', exact: true })).toContainText(
    'By name: From the paper list',
  );

  await page.getByRole('button', { name: 'Close the Session' }).click();
  await page.getByRole('button', { name: 'Close it' }).click();
  await expect(main).toContainText('Closed on 13 Tahsas 2019 E.C., 12:00.');
  await expect(main).toContainText('The power was cut');
  const missing = page.getByRole('table', { name: 'Did not come' });
  await expect(missing.getByRole('row', { name: yonas })).toContainText('Absent');
  await openMenu(page);
  await page.getByRole('radio', { name: amharicPreferences.languageName }).click();
  await expect(main).toContainText(amharic.reasons.paper_list);
  await expectAccessible(page);
});
