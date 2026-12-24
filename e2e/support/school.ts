import type { APIRequestContext, APIResponse } from '@playwright/test';
import type { Role } from '@wbssms/shared/identity';
import {
  HANA_ROW,
  peopleFile,
  REGULAR_ROW,
  YONAS_ROW,
} from '../../apps/api/test/support/spreadsheets.ts';
import { ADMINISTRATOR } from './administrator.ts';

/** The addresses of records that let every screen show something, and who may see them. */
export interface School {
  child: string;
  adult: string;
  openSession: string;
  closedSession: string;
  batch: string;
  user: string;
  /** The credentials of a user with this role. The Section Head has the Children. */
  users: Record<Role, { username: string; password: string }>;
}

type Body = { id: string; items: { id: string; name: string }[] } & Record<string, unknown>;

/** Makes a small school with requests, because every form has a test of its own. */
export async function makeSchool(request: APIRequestContext): Promise<School> {
  const read = async (answer: Promise<APIResponse>) => {
    const response = await answer;
    if (!response.ok()) throw new Error(`${response.url()}: ${await response.text()}`);
    return (response.status() === 204 ? undefined : await response.json()) as Body;
  };
  const get = (path: string) => read(request.get(`/api${path}`));
  const post = (path: string, data: object = {}) => read(request.post(`/api${path}`, { data }));
  const signIn = (credentials: object) => post('/session', credentials);

  await signIn(ADMINISTRATOR);
  const { items: sections } = await get('/sections');
  const children = sections.find(({ name }) => name === 'Children')!.id;
  const users = {} as School['users'];
  const ids = {} as Record<Role, string>;
  const roles: Role[] = [
    ...(['system_administrator', 'records_officer', 'hr_officer', 'hr_head'] as const),
    ...(['attendance_operator', 'section_head', 'auditor'] as const),
  ];
  const mark = crypto.randomUUID().slice(0, 8);
  for (const role of roles) {
    // Long and without a place to break the line, as an address for e-mail can be.
    const username = `${role.replaceAll('_', '')}withalongname${mark}`;
    users[role] = { username, password: 'made-up-passphrase' };
    ids[role] = (await post('/users', users[role])).id;
    await post(`/users/${ids[role]}/grants`, {
      role,
      // One administrator without an end date is enough, and other tests count on it.
      ...(role === 'system_administrator' && { endsOn: '2027-12-20' }),
      ...(role === 'section_head' && { sectionId: children }),
    });
  }

  const letters = [...mark].map((digit) => 'abcdefghijklmnop'[parseInt(digit, 16)]).join('');
  const names = { fatherName: `S${letters}`, grandfatherName: 'Example' };
  const phone = { phones: ['0900000001'] };
  await signIn(users.hr_officer);
  const register = (person: object, form: object) => post('/members', { ...person, form });
  const { id: child } = await register(
    {
      ...{ ...names, givenName: 'Hana' },
      personal: { gender: 'female', birthDate: { date: '2016-10-01', precision: 'year' } },
      contact: phone,
      family: { guardian: { relative: { kind: 'new', ...names, givenName: 'Sara', ...phone } } },
    },
    { type: 'child' },
  );
  const completed = { completionVerified: true, believerDeclared: true, bylawsAccepted: true };
  const adultWith = (givenName: string) => ({
    ...{ ...names, givenName },
    personal: { gender: 'male', birthDate: { date: '1980-01-01', precision: 'day' } },
    contact: phone,
  });
  const { id: adult } = await register(adultWith('Dawit'), { type: 'permanent', ...completed });
  const { id: head } = await register(adultWith('Tigist'), { type: 'permanent', ...completed });

  const programId = (
    await post('/attendance/programs', { name: `Lesson ${mark}`, sectionIds: [children] })
  ).id;
  const session = async (time: string) => {
    const day = { date: '2026-12-20', time, location: 'Example hall' };
    const { items } = await post('/attendance/sessions', { programId, ...day });
    await post(`/attendance/sessions/${items[0]!.id}/open`);
    return items[0]!.id;
  };
  const closedSession = await session('09:00');
  await post(`/attendance/sessions/${closedSession}/close`);
  const openSession = await session('11:00');
  const reason = { personId: child, reason: 'forgotten' };
  await post(`/attendance/sessions/${openSession}/check-ins`, reason);

  // A row for each state: ready, with an error, and possibly on record already.
  const file = peopleFile(
    { ...REGULAR_ROW, ...names, givenName: 'Meron' },
    { ...HANA_ROW, ...names, givenName: 'Liya', gender: null },
    { ...YONAS_ROW, ...names, givenName: 'Dawit', birthDate: '01/05/1972', phone: '0900000001' },
  );
  const { id: batch } = await read(
    request.post('/api/import/batches', {
      multipart: {
        file: {
          name: 'example.xlsx',
          mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
          buffer: Buffer.from(file),
        },
      },
    }),
  );

  await signIn(ADMINISTRATOR);
  await read(request.put(`/api/users/${ids.hr_head}/person`, { data: { personId: head } }));
  await signIn(users.hr_head);
  await post(`/people/${adult}/decisions`, {
    ...{ kind: 'status', status: 'suspended', startsOn: '2026-12-20', endsOn: '2027-02-20' },
    ...{ reason: 'A made-up reason', decisionReference: 'EX/1' },
  });
  await read(request.delete('/api/session'));
  return { child, adult, openSession, closedSession, batch, user: ids.section_head, users };
}
