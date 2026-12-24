import { readFile } from 'node:fs/promises';
import { uniquePerson } from './people.ts';
import { expect, type Page, type System, uniqueName } from './test.ts';
import { signInAs } from './users.ts';

export async function send(page: Page, path: string, data: object = {}) {
  const response = await page.request.post(`/api${path}`, { data });
  expect(response.ok(), `${path}: ${response.status()}`).toBe(true);
  return (await response.text()) ? response.json() : undefined;
}

/**
 * Three Sundays of a Program for Youth, in Tahsas and Tir 2019. Aaliyah comes to all of them, late
 * to the last. Aaron comes to the first alone. Signs in as an HR Officer.
 *
 * Whoever other tests of this worker have registered in Youth is expected too, and so is Absent.
 * These two have names that come first in the list.
 */
export async function threeSundays(page: Page, system: System) {
  await system.setClock('2027-01-03T05:50:00Z');
  await signInAs(page, 'hr_officer');
  const register = async (givenName: string) => {
    const names = uniquePerson(givenName);
    const { id } = await send(page, '/people', {
      ...names,
      personal: { gender: 'female', birthDate: { date: '2003-01-01', precision: 'day' } },
      contact: { phones: ['0911 23 45 67'] },
    });
    return { id, name: `${givenName} ${names.fatherName} Bekele` };
  };
  const aaliyah = await register('Aaliyah');
  const aaron = await register('Aaron');
  const { items } = await (await page.request.get('/api/sections')).json();
  const youth = items.find(({ name }: { name: string }) => name === 'Youth').id;
  const program = uniqueName('Bible study');
  const { id: programId } = await send(page, '/attendance/programs', {
    ...{ name: program, sectionIds: [youth] },
  });
  for (const [date, came] of [
    ['2027-01-03', [aaliyah, aaron]],
    ['2027-01-10', [aaliyah]],
    ['2027-01-17', [aaliyah]],
  ] as const) {
    await system.setClock(`${date}T05:50:00Z`);
    const { items: created } = await send(page, '/attendance/sessions', {
      ...{ programId, date, time: '09:00', location: 'Hall 2' },
    });
    const session = `/attendance/sessions/${created[0].id}`;
    await send(page, `${session}/open`);
    if (date === '2027-01-17') await system.setClock(`${date}T06:30:00Z`);
    for (const { id: personId } of came) {
      await send(page, `${session}/check-ins`, { personId, reason: 'no_card' });
    }
    await system.setClock(`${date}T08:00:00Z`);
    await send(page, `${session}/close`);
  }
  return { aaliyah, aaron, program };
}

export async function save(page: Page, button: string) {
  const saving = page.waitForEvent('download');
  await page.getByRole('button', { name: button, exact: true }).click();
  const download = await saving;
  return { name: download.suggestedFilename(), file: await readFile(await download.path()) };
}
