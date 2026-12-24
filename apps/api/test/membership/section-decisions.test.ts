import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import { whileChangesWait } from '../support/audit.ts';
import type { TestClient } from '../support/client.ts';
import {
  answerTo,
  move,
  periodsOf,
  possible,
  record,
  signInAsHrHead,
  termination,
} from '../support/decisions.ts';
import { registerWithGuardian } from '../support/family.ts';
import {
  CHILD_FORM,
  fileForm,
  PERMANENT_FORM,
  registerMember,
  standingOf,
} from '../support/membership.ts';
import { bornOn, HANA, register, YONAS } from '../support/people.ts';
import { ADULTS, INTERMEDIATES, JUNIORS, SECTIONS } from '../support/settings.ts';
import { startTestSystem, type TestSystem } from '../support/system.ts';
import { CHILDREN, signInWith, YOUTH } from '../support/users.ts';

/** Moves to another Section. Everyone was registered on 1 December 2026, and it is the 20th. */

const REGISTERED = '2026-12-01';
const TODAY = '2026-12-20';
let system: TestSystem;
let officer: TestClient;
let head: TestClient;
beforeEach(async () => {
  system = await startTestSystem({ now: `${REGISTERED}T09:00:00Z` });
  officer = await signInWith(system, { role: 'records_officer' });
  head = await signInAsHrHead(system);
});
afterEach(() => system.stop());

const atToday = () => system.clock.set(`${TODAY}T09:00:00Z`);
const sectionOf = async (id: string) => (await officer.get(`/api/people/${id}`)).body.sectionId;

test('a move is dated, and does not alter the Member Number', async () => {
  const { id, memberNumber } = await registerMember(officer, HANA, CHILD_FORM);
  atToday();

  await record(head, id, move(JUNIORS, '2027-01-09'));

  expect(memberNumber).toBe('C190001');
  expect([await sectionOf(id), (await standingOf(officer, id)).memberNumber]).toEqual([
    ...[CHILDREN, memberNumber],
  ]);
  system.clock.set('2027-01-09T09:00:00Z');
  expect([await sectionOf(id), (await standingOf(officer, id)).memberNumber]).toEqual([
    ...[JUNIORS, memberNumber],
  ]);
  expect(await periodsOf(head, id, 'section')).toEqual([
    [CHILDREN, REGISTERED, '2027-01-08'],
    [JUNIORS, '2027-01-09', null],
  ]);
  // Nothing else has changed.
  expect(await periodsOf(head, id, 'status')).toEqual([['active', REGISTERED, null]]);
});

test('every Section but the present one is offered and accepted, also for a Learner', async () => {
  const learner = await register(officer, HANA);
  atToday();

  for (const [from, to] of [
    [CHILDREN, ADULTS],
    [ADULTS, YOUTH],
    [YOUTH, INTERMEDIATES],
    [INTERMEDIATES, JUNIORS],
    [JUNIORS, CHILDREN],
  ] as const) {
    const { sections } = await possible(head, learner, TODAY);
    expect(sections).toEqual(SECTIONS.filter((id) => id !== from));
    expect(await answerTo(head, learner, move(from, TODAY))).toEqual([409, 'people.same_section']);
    await record(head, learner, move(to, TODAY));
    expect(await sectionOf(learner)).toBe(to);
  }
  expect(await answerTo(head, learner, move(crypto.randomUUID(), TODAY))).toEqual([
    400,
    'settings.section_not_found',
  ]);
});

describe('the day', () => {
  test('is neither before the registration nor before the last move', async () => {
    const id = await register(officer, HANA);
    atToday();
    expect(await answerTo(head, id, move(JUNIORS, '2026-11-30'))).toEqual([
      400,
      'people.before_registration',
    ]);
    expect(await answerTo(head, id, move(JUNIORS, '2027-12-22'))).toEqual([
      400,
      'people.too_far_ahead',
    ]);
    await record(head, id, move(JUNIORS, '2026-12-10'));

    expect(await possible(head, id, '2026-12-09')).toMatchObject({
      sections: [],
      earliest: { section: '2026-12-10' },
    });
    expect(await answerTo(head, id, move(YOUTH, '2026-12-09'))).toEqual([409, 'people.later_move']);
    await record(head, id, move(YOUTH, '2026-12-11'));
    expect(await periodsOf(head, id, 'section')).toEqual([
      [CHILDREN, REGISTERED, '2026-12-09'],
      [JUNIORS, '2026-12-10', '2026-12-10'],
      [YOUTH, '2026-12-11', null],
    ]);
  });

  test('may be before a move that is still to come, which gives way', async () => {
    const id = await register(officer, HANA);
    atToday();
    await record(head, id, move(JUNIORS, '2027-01-09'));
    expect((await possible(head, id, TODAY)).replaces.section).toBe('2027-01-09');

    await record(head, id, move(YOUTH, TODAY));

    system.clock.set('2027-01-09T09:00:00Z');
    expect(await sectionOf(id)).toBe(YOUTH);
  });

  test('has nothing to do with the changes of Status', async () => {
    const { id } = await registerMember(officer, YONAS, PERMANENT_FORM);
    atToday();
    await record(head, id, await termination(head, '2026-12-15'), move(ADULTS, '2026-12-10'));

    expect(await sectionOf(id)).toBe(ADULTS);
  });
});

describe('someone who was too young for a Section', () => {
  test('gets one from the day on which they are old enough', async () => {
    // 4 years old on 12 Tahsas 2019: 21 December 2026.
    const id = await register(officer, bornOn(HANA, '2022-12-21'));
    atToday();

    expect(await possible(head, id, TODAY)).toMatchObject({
      sections: [],
      earliest: { section: REGISTERED },
    });
    expect(await answerTo(head, id, move(CHILDREN, TODAY))).toEqual([
      400,
      'people.too_young_for_section',
    ]);
    expect((await possible(head, id, '2026-12-21')).sections).toEqual([...SECTIONS]);
    await record(head, id, move(CHILDREN, '2026-12-21'));

    expect(await sectionOf(id)).toBeNull();
    system.clock.set('2026-12-21T09:00:00Z');
    expect(await sectionOf(id)).toBe(CHILDREN);
    expect(await fileForm(officer, id, CHILD_FORM)).toBe('C190001');
  });

  test('can still file a Form before a planned Section begins', async () => {
    const id = await register(officer, bornOn(HANA, '2022-12-21'));
    system.clock.set('2026-12-22T09:00:00Z');
    await record(head, id, move(JUNIORS, '2027-01-09'));

    // The number needs a Section today. The move goes on as planned.
    expect(await fileForm(officer, id, CHILD_FORM)).toBe('C190001');

    expect(await sectionOf(id)).toBe(CHILDREN);
    system.clock.set('2027-01-09T09:00:00Z');
    expect(await sectionOf(id)).toBe(JUNIORS);
  });
});

test('someone on record only for another person has no Section to move from', async () => {
  const { guardian } = await registerWithGuardian(officer, HANA);
  atToday();

  expect(await possible(head, guardian, TODAY)).toMatchObject({
    sections: [],
    earliest: { section: null },
  });
  expect(await answerTo(head, guardian, move(ADULTS, TODAY))).toEqual([
    409,
    'people.not_registered',
  ]);
});

test('two moves at the same moment follow each other', async () => {
  const id = await register(officer, HANA);
  atToday();

  const answers = await whileChangesWait(system, 2, () => [
    answerTo(head, id, move(JUNIORS, TODAY)),
    answerTo(head, id, move(JUNIORS, TODAY)),
  ]);

  expect(answers.sort()).toEqual([[204], [409, 'people.same_section']]);
});
