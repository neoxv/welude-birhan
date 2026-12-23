import { randomUUID } from 'node:crypto';
import type { Role } from '@wbssms/shared/identity';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { auditEntries } from '../support/audit.ts';
import {
  CHILD_FORM,
  file,
  FIRST_SEMESTER,
  membershipOf,
  PERMANENT_FORM,
  registerMember,
} from '../support/membership.ts';
import { answered, HANA, register, YONAS } from '../support/people.ts';
import { startTestSystem, type TestSystem } from '../support/system.ts';
import { CHILDREN, signInWith, YOUTH } from '../support/users.ts';

/** What each role sees of a Membership, and who may file Forms. */

const standing = { memberNumber: 'C190001', category: 'child', status: 'active' };
let system: TestSystem;
let hana: string;
let yonas: string;
let learner: string;
beforeAll(async () => {
  system = await startTestSystem();
  const officer = await signInWith(system, { role: 'records_officer' });
  hana = (await registerMember(officer, HANA, CHILD_FORM)).id;
  yonas = (await registerMember(officer, YONAS, FIRST_SEMESTER)).id;
  learner = await register(officer, YONAS);
});
afterAll(() => system.stop());

const signInAs = (role: Role, sectionId?: string) =>
  signInWith(system, { role, ...(sectionId && { sectionId }) });

describe('each role', () => {
  test.each([
    { role: 'system_administrator' as const, seesForms: false, files: false },
    { role: 'records_officer' as const, seesForms: true, files: true },
    { role: 'hr_officer' as const, seesForms: true, files: true },
    { role: 'hr_head' as const, seesForms: true, files: false },
    { role: 'section_head' as const, sectionId: CHILDREN, seesForms: true, files: false },
  ])('$role sees the standing, and the Forms with the personal details', async (row) => {
    const { role, sectionId, seesForms, files } = row;
    const browser = await signInAs(role, sectionId);
    const views = async () => (await auditEntries(system, 'people.child_details_viewed')).length;
    const before = await views();

    const { membership } = await membershipOf(browser, hana);

    expect(membership).toMatchObject(standing);
    expect('forms' in membership).toBe(seesForms);
    expect(await views()).toBe(before + (seesForms ? 1 : 0));
    expect((await browser.get(`/api/people/${hana}`)).body).toMatchObject(standing);
    const { items } = (await browser.get('/api/people')).body;
    expect(items.find(({ id }: { id: string }) => id === hana)).toMatchObject(standing);

    if (role !== 'section_head') {
      const { canFile } = await membershipOf(browser, learner);
      expect(canFile).toEqual(files ? ['temporary', 'permanent', 'honorary'] : []);
    }
    const target = { ...(await answered(browser, HANA)), form: CHILD_FORM };
    expect((await browser.post('/api/members', target)).status).toBe(files ? 201 : 403);
    // Refused for who they are before anything is said about the person.
    expect((await file(browser, hana, CHILD_FORM)).status).toBe(files ? 409 : 403);
  });

  test.each(['attendance_operator', 'auditor'] as const)(
    '%s sees and files nothing',
    async (role) => {
      const browser = await signInAs(role);
      for (const { status, body } of [
        await browser.get(`/api/people/${hana}/membership`),
        await file(browser, learner, PERMANENT_FORM),
        await browser.post('/api/members', { ...HANA, form: CHILD_FORM }),
      ]) {
        expect([status, body.code]).toEqual([403, 'app.no_access']);
      }
    },
  );
});

test('a Section limits what is seen and filed', async () => {
  const head = await signInAs('section_head', CHILDREN);
  const officer = await signInAs('records_officer', CHILDREN);

  for (const browser of [head, officer]) {
    expect((await browser.get(`/api/people/${yonas}/membership`)).status).toBe(403);
  }
  // Nor does the answer tell whether someone exists elsewhere.
  for (const id of [yonas, randomUUID()]) {
    const { status, body } = await file(officer, id, PERMANENT_FORM);
    expect([status, body.code]).toEqual([403, 'app.no_access']);
  }
  expect((await officer.post('/api/members', { ...YONAS, form: PERMANENT_FORM })).status).toBe(403);
  const child = { ...(await answered(officer, HANA)), form: CHILD_FORM };
  expect((await officer.post('/api/members', child)).status).toBe(201);
});

test('someone who is not signed in sees and files nothing', async () => {
  const nobody = system.client();
  expect((await nobody.get(`/api/people/${hana}/membership`)).status).toBe(401);
  expect((await file(nobody, learner, PERMANENT_FORM)).status).toBe(401);
  expect((await nobody.post('/api/members', { ...HANA, form: CHILD_FORM })).status).toBe(401);
});

test('an officer of the Youth Section files for a Learner there', async () => {
  const officer = await signInAs('hr_officer', YOUTH);
  expect((await file(officer, learner, PERMANENT_FORM)).status).toBe(201);
});
