import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import type { TestClient } from '../support/client.ts';
import { record, signInAsHrHead, termination } from '../support/decisions.ts';
import {
  CHILD_FORM,
  FIRST_SEMESTER,
  PERMANENT_FORM,
  registerMember,
} from '../support/membership.ts';
import { bornOn, HANA, register, YONAS } from '../support/people.ts';
import { counts, listed, rowsOf, summary, sumsOf } from '../support/reports.ts';
import { found } from '../support/searching.ts';
import { ADULTS, JUNIORS } from '../support/settings.ts';
import { startTestSystem, type TestSystem } from '../support/system.ts';
import { CHILDREN, signInWith, YOUTH } from '../support/users.ts';

/**
 * On 20 December: Hana, a Child in Children; Yonas, a Candidate in Youth; Ruth, a Regular Member in
 * Adults; Abel, a Learner in Juniors; and Tigist, the HR Head, a Learner in Adults. Two guardians.
 * Ruth has left from the 22nd, and Hana is in Juniors from the 23rd. Today is the 24th.
 */
let system: TestSystem;
let officer: TestClient;
beforeAll(async () => {
  system = await startTestSystem();
  officer = await signInWith(system, { role: 'hr_officer' });
  const head = await signInAsHrHead(system);
  const hana = await registerMember(officer, HANA, CHILD_FORM);
  await registerMember(officer, YONAS, FIRST_SEMESTER);
  const ruth = await registerMember(
    officer,
    {
      ...bornOn(YONAS, '1985-01-01'),
      givenName: 'Ruth',
      personal: { gender: 'female', birthDate: { date: '1985-01-01', precision: 'day' } },
    },
    PERMANENT_FORM,
  );
  await register(officer, { ...bornOn(HANA, '2013-01-01'), givenName: 'Abel' });
  system.clock.set('2026-12-24T09:00:00Z');
  await record(head, ruth.id, await termination(head, '2026-12-22'));
  await record(head, hana.id, { kind: 'section', sectionId: JUNIORS, startsOn: '2026-12-23' });
});
afterAll(() => system.stop());

describe('the summary of a day', () => {
  test('counts Members by Category and Status, and Learners apart from them', async () => {
    const today = await summary(officer);

    expect(today.day).toBe('2026-12-24');
    expect(counts(today.total)).toEqual([2, 1, 2]);
    expect(rowsOf(today.byCategory)).toEqual({
      child: [1, 0, 0],
      candidate: [1, 0, 0],
      regular: [0, 1, 0],
      null: [0, 0, 2],
    });
    expect(rowsOf(today.byStatus)).toEqual({
      active: [1, 0, 0],
      probation: [1, 0, 0],
      terminated: [0, 1, 0],
      null: [0, 0, 2],
    });
    expect(rowsOf(today.bySection)).toEqual({
      [JUNIORS]: [1, 0, 1],
      [YOUTH]: [1, 0, 0],
      [ADULTS]: [0, 1, 1],
    });
    // Tigist is registered as a man, like everyone made from YONAS.
    expect(rowsOf(today.byGender)).toEqual({ female: [1, 1, 1], male: [1, 0, 1] });
  });

  test('goes by what held on that day, also of who has left or moved since', async () => {
    const before = await summary(officer, { day: '2026-12-21' });

    expect(counts(before.total)).toEqual([3, 0, 2]);
    expect(rowsOf(before.byStatus)).toEqual({
      active: [2, 0, 0],
      probation: [1, 0, 0],
      null: [0, 0, 2],
    });
    expect(rowsOf(before.bySection)).toEqual({
      [CHILDREN]: [1, 0, 0],
      [JUNIORS]: [0, 0, 1],
      [YOUTH]: [1, 0, 0],
      [ADULTS]: [1, 0, 1],
    });
    expect(counts((await summary(officer, { day: '2026-12-22' })).total)).toEqual([2, 1, 2]);
  });

  test('names every Category, Status, Section and gender, also those without anyone', async () => {
    const { byCategory, byStatus, bySection, byGender } = await summary(officer);

    expect(byCategory.map(({ category }: { category: string }) => category)).toEqual([
      ...['child', 'candidate', 'regular', 'special_regular', 'honorary', null],
    ]);
    expect(byStatus).toHaveLength(6);
    expect(bySection).toHaveLength(5);
    expect(byGender).toHaveLength(2);
  });

  test('has nobody before the first record, and a day in the future is refused', async () => {
    const early = await summary(officer, { day: '2026-12-19' });
    expect(counts(early.total)).toEqual([0, 0, 0]);
    expect(await listed(officer, { day: '2026-12-19' })).toEqual([]);

    // What is planned is for HR only, and nobody knows who will register until then.
    for (const ask of [summary, listed]) {
      expect(await ask(officer, { day: '2026-12-25' })).toEqual([400, 'reports.day_in_future']);
      expect(await ask(officer, { day: '2026-12-24' })).not.toContain(400);
    }
  });
});

describe('the list', () => {
  test('has the people whom the summary counts, for every filter of the register', async () => {
    const { lists } = (await officer.get('/api/lists')).body;
    const filters: [object, number][] = [
      ...([
        [{}, 5],
        [{ text: 'hanna' }, 1],
        [{ text: '0922 00 00 01' }, 2],
        [{ sectionId: JUNIORS }, 2],
        [{ kind: 'learner' }, 2],
        [{ kind: 'member' }, 3],
        [{ category: 'regular' }, 1],
        [{ status: 'terminated' }, 1],
        [{ minAge: 18 }, 3],
        [{ maxAge: 17, gender: 'female' }, 2],
        [{ gender: 'male' }, 2],
        [{ educationLevelId: lists.education_levels[0].id }, 0],
        [{ occupationId: lists.occupations[0].id }, 0],
        [{ employmentId: lists.employment[0].id }, 0],
        [{ profile: 'incomplete' }, 5],
      ] as [object, number][]),
    ];
    for (const [search, size] of filters) {
      const about = JSON.stringify(search);
      const counted = await summary(officer, { search });
      const names = await listed(officer, { search });
      expect(names, about).toHaveLength(size);
      const total = counts(counted.total);
      expect(
        total.reduce((sum, count) => sum + count, 0),
        about,
      ).toBe(size);
      expect(sumsOf(counted), about).toEqual([total, total, total, total]);
      // The register also has the two guardians, who are neither Learners nor Members.
      const inRegister = (await found(officer, search)).filter((name) => name !== 'Sara');
      expect([...names].sort(), about).toEqual(inRegister.sort());
    }
  });

  test('is ordered by name, and says how each stood on the day', async () => {
    const { body } = await officer.post('/api/reports/members/list', { day: '2026-12-21' });

    expect(body).toMatchObject({ day: '2026-12-21', total: 5, pageSize: 50 });
    expect(body.items.map(({ givenName }: { givenName: string }) => givenName)).toEqual([
      ...['Abel', 'Hana', 'Ruth', 'Tigist', 'Yonas'],
    ]);
    expect(body.items[2]).toMatchObject({ status: 'active', sectionId: ADULTS });
    expect(body.items[0]).not.toHaveProperty('birthDate');
  });
});

test('a Section Head reports on the people who were in the Section on the day', async () => {
  const head = await signInWith(system, { role: 'section_head', sectionId: CHILDREN });

  expect(await listed(head)).toEqual([]);
  expect(await listed(head, { day: '2026-12-21' })).toEqual(['Hana']);
  const then = await summary(head, { day: '2026-12-21' });
  expect(counts(then.total)).toEqual([1, 0, 0]);
  expect(then.bySection).toEqual([
    { sectionId: CHILDREN, members: 1, terminated: 0, learners: 0 },
  ]);
  // Hana is in Juniors now, so her personal details are not for this Section Head any more.
  expect(rowsOf(then.byGender)).toEqual({ null: [1, 0, 0] });
  for (const search of [{ gender: 'female' }, { text: '0922000001' }, { maxAge: 17 }]) {
    expect(await listed(head, { search, day: '2026-12-21' })).toEqual([]);
  }
  const juniors = await signInWith(system, { role: 'section_head', sectionId: JUNIORS });
  expect(await listed(juniors, { search: { gender: 'female' } })).toEqual(['Abel', 'Hana']);
  expect(await listed(juniors, { day: '2026-12-21' })).toEqual(['Abel']);
});
