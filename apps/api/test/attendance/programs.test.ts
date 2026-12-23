import { expect } from 'vitest';
import { auditEntries } from '../support/audit.ts';
import { createProgram } from '../support/attendance.ts';
import { INTERMEDIATES } from '../support/settings.ts';
import { test } from '../support/test.ts';
import { CHILDREN, signInWith, YOUTH } from '../support/users.ts';

test('an HR Officer creates an open Program and one for chosen Sections', async ({ system }) => {
  const officer = await signInWith(system, { role: 'hr_officer' });

  const liturgy = await officer.post('/api/attendance/programs', {
    name: ' Sunday liturgy ',
    sectionIds: null,
  });
  const lesson = await officer.post('/api/attendance/programs', {
    name: 'Bible study',
    sectionIds: [YOUTH, INTERMEDIATES, YOUTH],
  });

  expect([liturgy.status, liturgy.body]).toEqual([
    201,
    { id: expect.any(String), name: 'Sunday liturgy', sectionIds: null },
  ]);
  expect(lesson.body.sectionIds).toEqual([YOUTH, INTERMEDIATES]);
  expect((await officer.get('/api/attendance/programs')).body).toEqual({
    items: [lesson.body, liturgy.body],
  });
  expect(await auditEntries(system, 'attendance.program_created')).toMatchObject([
    { record_type: 'attendance.program', record_id: liturgy.body.id },
    {
      record_id: lesson.body.id,
      changes: {
        name: { old: null, new: 'Bible study' },
        sectionIds: { old: null, new: [YOUTH, INTERMEDIATES] },
      },
    },
  ]);
});

test('a Program needs a name of its own, and Sections that exist', async ({ system }) => {
  await createProgram(system, 'Sunday liturgy');
  const officer = await signInWith(system, { role: 'hr_officer' });
  const attempt = async (program: object) => {
    const { status, body } = await officer.post('/api/attendance/programs', program);
    return [status, body.code];
  };

  expect(await attempt({ name: 'sunday LITURGY', sectionIds: [YOUTH] })).toEqual([
    409,
    'attendance.program_name_taken',
  ]);
  expect(await attempt({ name: 'Choir', sectionIds: [crypto.randomUUID()] })).toEqual([
    400,
    'settings.section_not_found',
  ]);
  // Neither open nor for a Section.
  for (const sectionIds of [[], undefined]) {
    expect(await attempt({ name: 'Choir', sectionIds })).toEqual([400, 'app.invalid_request']);
  }
  expect(await attempt({ name: ' ', sectionIds: null })).toEqual([400, 'app.invalid_request']);
  expect((await officer.get('/api/attendance/programs')).body.items).toHaveLength(1);
});

test('an HR Officer of one Section creates Programs only for that Section', async ({ system }) => {
  const officer = await signInWith(system, { role: 'hr_officer', sectionId: YOUTH });
  const attempt = async (name: string, sectionIds: string[] | null) =>
    (await officer.post('/api/attendance/programs', { name, sectionIds })).status;

  expect(await attempt('Bible study', [YOUTH])).toBe(201);
  expect(await attempt('Choir', [YOUTH, CHILDREN])).toBe(403);
  expect(await attempt('Liturgy', null)).toBe(403);
  const { items } = (await officer.get('/api/attendance/programs')).body;
  expect(items.map(({ name }: { name: string }) => name)).toEqual(['Bible study']);
});
