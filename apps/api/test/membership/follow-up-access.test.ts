import type { Role } from '@wbssms/shared/identity';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import {
  FOLLOW_UP_LISTS,
  followUp,
  type FollowUpList,
  LISTS_BY_ROLE,
} from '../support/follow-up.ts';
import {
  CHILD_FORM,
  FIRST_SEMESTER,
  PERMANENT_FORM,
  registerMember,
  TRANSFER,
} from '../support/membership.ts';
import { bornOn, HANA, register, YONAS } from '../support/people.ts';
import { record, signInAsHrHead, termination } from '../support/decisions.ts';
import { correctBirth } from '../support/editing.ts';
import { guardedBy } from '../support/family.ts';
import { ADULTS, INTERMEDIATES } from '../support/settings.ts';
import { startTestSystem, type TestSystem } from '../support/system.ts';
import { CHILDREN, signInWith, YOUTH } from '../support/users.ts';

/** Who may read which follow-up list, and whom they find on it. */

const lists = Object.keys(FOLLOW_UP_LISTS) as FollowUpList[];

/** The Sections of the people on each list. */
const onList: Record<FollowUpList, (string | null)[]> = {
  'turned-18': [INTERMEDIATES, YOUTH],
  'birth-dates': [INTERMEDIATES, YOUTH],
  ages: [YOUTH, ADULTS],
  guardians: [INTERMEDIATES, YOUTH],
  probations: [YOUTH, ADULTS],
  sections: [YOUTH, ADULTS, null],
  'old-dates': [YOUTH, ADULTS],
};

let system: TestSystem;
beforeAll(async () => {
  system = await startTestSystem();
  const officer = await signInWith(system, { role: 'records_officer' });
  for (const sectionId of [INTERMEDIATES, YOUTH]) {
    const child = (birthDate: string, precision = 'day') => ({
      ...bornOn(HANA, birthDate, precision),
      sectionId,
    });
    await registerMember(officer, child('2008-12-21'), CHILD_FORM);
    await registerMember(officer, child('2009-03-10', 'year'), CHILD_FORM);
  }
  for (const [birthDate, sectionId] of [
    ['2000-01-01', YOUTH],
    ['1980-01-01', ADULTS],
  ] as const) {
    await registerMember(officer, { ...bornOn(YONAS, birthDate), sectionId }, TRANSFER);
  }
  // Two whose birth date turns out to be that of someone of 15.
  for (const sectionId of [YOUTH, ADULTS]) {
    const guarded = { ...YONAS, family: HANA.family, sectionId };
    const { id } = await registerMember(officer, guarded, PERMANENT_FORM);
    await correctBirth(officer, id, '2011-10-01');
  }
  // Two whose papers are of the year before.
  for (const [birthDate, sectionId] of [
    ['2000-01-01', YOUTH],
    ['1980-01-01', ADULTS],
  ] as const) {
    await registerMember(
      officer,
      { ...bornOn(YONAS, birthDate), sectionId },
      { ...PERMANENT_FORM, filedOn: '2025-10-01' },
    );
  }
  // Two whose father dies.
  const father = await registerMember(officer, bornOn(YONAS, '1980-01-01'), FIRST_SEMESTER);
  for (const sectionId of [INTERMEDIATES, YOUTH]) {
    await register(officer, { ...bornOn(HANA, '2010-06-01'), ...guardedBy(father.id), sectionId });
  }
  const head = await signInAsHrHead(system);
  await record(head, father.id, await termination(head, '2026-12-20', 'death'));
  // Two who fit nowhere: a Learner of 26 among the Adults, and a child who turns 4 without a Section.
  await register(officer, { ...bornOn(YONAS, '2000-01-01'), sectionId: ADULTS });
  await register(officer, bornOn(HANA, '2023-03-01'));
  system.clock.set('2027-03-10T09:00:00Z');
});
afterAll(() => system.stop());

const signIn = (role: Role, sectionId?: string) =>
  signInWith(system, { role, ...(sectionId && { sectionId }) });

const sectionsOf = ({ items }: { items: { sectionId: string | null }[] }) =>
  [...new Set(items.map(({ sectionId }) => sectionId))].sort();

describe('each role reads the lists that it acts on, and no other', () => {
  test.each<{ role: Role; sectionId?: string }>([
    { role: 'system_administrator' },
    { role: 'records_officer' },
    { role: 'hr_officer' },
    { role: 'hr_head' },
    { role: 'attendance_operator' },
    { role: 'section_head', sectionId: YOUTH },
    { role: 'auditor' },
  ])('$role', async ({ role, sectionId }) => {
    const browser = await signIn(role, sectionId);
    for (const list of lists) {
      const { status, body } = await browser.get(`/api/follow-up/${list}`);
      if (LISTS_BY_ROLE.some((each) => each.list === list && each.role === role)) {
        expect(sectionsOf(body), list).toEqual([...onList[list]].sort());
      } else {
        expect([status, body.code], list).toEqual([403, 'app.no_access']);
      }
    }
  });

  test('nobody who is not signed in', async () => {
    for (const list of lists) {
      expect((await system.client().get(`/api/follow-up/${list}`)).status).toBe(401);
    }
  });
});

test.each(LISTS_BY_ROLE)(
  '$list: an $role of one Section finds and counts only its people',
  async ({ list, role }) => {
    const whole = await followUp(await signIn(role), list);
    const inYouth = whole.items.filter(
      ({ sectionId }: { sectionId: string | null }) => sectionId === YOUTH,
    );
    expect(inYouth.length).toBeGreaterThan(0);
    expect(inYouth.length).toBeLessThan(whole.total);

    const own = await followUp(await signIn(role, YOUTH), list);

    expect(own.items).toEqual(inYouth);
    expect(own.total).toBe(inYouth.length);
    // Not a word about the others in a Section where nobody is on the list.
    expect(await followUp(await signIn(role, CHILDREN), list)).toEqual({
      ...{ items: [], total: 0, pageSize: 50 },
    });
  },
);

test('a page that does not exist is refused, and one after the last is empty', async () => {
  const officer = await signIn('records_officer');
  expect((await officer.get('/api/follow-up/turned-18?page=0')).status).toBe(400);
  const { status, body } = await officer.get('/api/follow-up/turned-18?page=9');
  expect([status, body.items.length, body.total]).toEqual([200, 0, 2]);
});
