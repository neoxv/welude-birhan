import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import { auditEntries } from '../support/audit.ts';
import type { TestClient } from '../support/client.ts';
import {
  callOff,
  leave,
  linkAccount,
  move,
  periodsOf,
  record,
  signInAsHrHead,
  termination,
} from '../support/decisions.ts';
import {
  fileForm,
  FIRST_SEMESTER,
  membershipOf,
  PERMANENT_FORM,
  registerMember,
  standingOf,
} from '../support/membership.ts';
import { compare, comparisonOf, join, merge, pairsFor } from '../support/merging.ts';
import { register, YONAS } from '../support/people.ts';
import { startTestSystem, type TestSystem } from '../support/system.ts';
import { CHILDREN, createUser, signInWith, YOUTH } from '../support/users.ts';

/** Memberships and Sections of two records that are joined. */

let system: TestSystem;
let officer: TestClient;
let head: TestClient;
beforeEach(async () => {
  system = await startTestSystem({ now: '2026-01-10T09:00:00Z' });
  officer = await signInWith(system, { role: 'records_officer' });
  head = await signInAsHrHead(system);
});
afterEach(() => system.stop());

const on = (day: string) => system.clock.set(`${day}T09:00:00Z`);
const memberOn = (day: string, form: object = PERMANENT_FORM) => {
  on(day);
  return registerMember(officer, YONAS, form);
};
const found = async (text: string) =>
  (await officer.post('/api/people/search', { text })).body.items.map(
    ({ id }: { id: string }) => id,
  );
const saysRight = async (browser: TestClient, rightId: string, otherId: string, more = {}) =>
  browser.post('/api/duplicate-pairs/standing', {
    ...{ rightId, otherId, reason: 'By the minutes of the council' },
    state: (await comparisonOf(browser, rightId, otherId)).state,
    ...more,
  });

test('a Learner who is kept takes over the Membership of the other', async () => {
  const learner = await register(officer, YONAS);
  const member = await memberOn('2026-02-01');

  await join(officer, { kept: learner, merged: member.id });

  expect(await standingOf(officer, learner)).toMatchObject({
    ...{ memberNumber: member.memberNumber, status: 'active', category: 'regular' },
  });
});

describe('two Memberships', () => {
  test('that agree go on as the one that began first', async () => {
    const first = await memberOn('2026-02-01', { ...PERMANENT_FORM, oldPaperId: 'WB/12/2015' });
    const second = await memberOn('2026-03-01', { ...PERMANENT_FORM, oldPaperId: 'WB/98/2016' });

    await join(officer, { kept: second.id, merged: first.id });

    const { membership } = (await membershipOf(officer, second.id)) as {
      membership: { memberNumber: string; joinedOn: string; forms: object[] };
    };
    expect(membership).toMatchObject({
      ...{ memberNumber: first.memberNumber, joinedOn: '2026-02-01', oldPaperId: 'WB/12/2015' },
    });
    expect(membership.forms).toHaveLength(2);
    expect(await periodsOf(officer, second.id, 'status')).toEqual([['active', '2026-02-01', null]]);
    expect(await periodsOf(officer, second.id, 'category')).toEqual([
      ['regular', '2026-02-01', null],
    ]);
    for (const text of [first.memberNumber, second.memberNumber, 'WB/12/2015', 'WB/98/2016']) {
      expect(await found(text)).toEqual([second.id]);
    }
    // The number that is no longer used is not given to anyone else.
    const next = await memberOn('2026-03-02');
    expect([first.memberNumber, second.memberNumber]).not.toContain(next.memberNumber);
  });

  test('that differ wait for an HR Head, who says which one is right', async () => {
    const former = await memberOn('2026-02-01');
    await record(head, former.id, await termination(head, '2026-02-20'));
    const again = await memberOn('2026-04-01');
    const pair = { kept: former.id, merged: again.id };
    // `register` says that whoever is alike is somebody else, and the list leaves them out.
    const { outcome } = await comparisonOf(officer, pair.kept, pair.merged);
    expect(outcome).toMatchObject({ needsStanding: true, standing: [] });
    const refused = await merge(officer, pair);
    expect([refused.status, refused.body.code]).toEqual([409, 'merging.standing_needed']);
    expect((await saysRight(officer, again.id, former.id)).status).toBe(403);

    expect((await saysRight(head, again.id, former.id)).status).toBe(204);
    await join(officer, pair);

    // They had left, and were a Member again from the day of the second registration.
    expect(await periodsOf(officer, pair.kept, 'status')).toEqual([
      ['active', '2026-02-01', '2026-02-19'],
      ['terminated', '2026-02-20', '2026-03-31'],
      ['active', '2026-04-01', null],
    ]);
    expect(await standingOf(officer, pair.kept)).toMatchObject({
      memberNumber: former.memberNumber,
    });
  });

  test('that differ can go on as the one that began first', async () => {
    const first = await memberOn('2026-02-01');
    await record(head, first.id, leave('2026-02-10'));
    const second = await memberOn('2026-03-01');
    await saysRight(head, first.id, second.id);
    await join(officer, { kept: second.id, merged: first.id });
    expect(await periodsOf(officer, second.id, 'status')).toEqual([
      ['active', '2026-02-01', '2026-02-09'],
      ['on_leave', '2026-02-10', null],
    ]);
  });

  test('that change after the HR Head has said so are looked at again', async () => {
    const first = await memberOn('2026-02-01');
    const second = await memberOn('2026-03-01', FIRST_SEMESTER);
    await saysRight(head, first.id, second.id);
    await fileForm(officer, second.id, PERMANENT_FORM);
    await record(head, first.id, leave('2026-03-01'));
    const { status, body } = await merge(officer, { kept: first.id, merged: second.id });
    expect([status, body.code]).toEqual([409, 'merging.standing_needed']);
  });

  test('are not for an HR Head who is one of the two people, or may be', async () => {
    const first = await memberOn('2026-02-01');
    await record(head, first.id, leave('2026-02-10'));
    const second = await memberOn('2026-03-01');
    const { id, credentials } = await createUser(await system.signInAsAdministrator(), 'selam', [
      { role: 'hr_head' },
    ]);
    const selam = await system.signIn(credentials);
    expect((await comparisonOf(selam, first.id, second.id)).mayChooseStanding).toBe(false);
    expect((await saysRight(selam, first.id, second.id)).status).toBe(403);
    await linkAccount(system, id, second.id);
    expect((await saysRight(selam, first.id, second.id)).status).toBe(403);
  });

  test('that agree leave an HR Head nothing to say', async () => {
    const [first, second] = [await memberOn('2026-02-01'), await memberOn('2026-03-01')];
    const { status, body } = await saysRight(head, first.id, second.id);
    expect([status, body.code]).toEqual([409, 'merging.standing_agrees']);
  });
});

test('an HR Head gets the pairs that wait for them, and no others', async () => {
  const children = await signInWith(system, { role: 'records_officer', sectionId: CHILDREN });
  expect(await pairsFor(children)).toEqual([]);
  // Alike, but nobody has decided about them: a correction made them so.
  const corrected = async (from: string) => {
    on(from);
    const { id } = await registerMember(
      officer,
      { ...YONAS, givenName: 'Abel', contact: { phones: ['0911 77 77 77'] } },
      PERMANENT_FORM,
    );
    return id;
  };
  const { id: yonas } = await memberOn('2026-02-01');
  const abel = await corrected('2026-03-01');
  const { version } = (await officer.get(`/api/people/${abel}/details`)).body;
  await officer.patch(`/api/people/${abel}/details`, {
    ...{ version, reason: 'Misheard', changes: { givenName: 'Yonas' } },
  });
  const ids = async (browser: TestClient) =>
    (await pairsFor(browser)).map(({ people }) => people.map(({ id }) => id).sort());

  expect(await ids(officer)).toEqual([[yonas, abel].sort()]);
  expect(await ids(head)).toEqual([]);
  await record(head, yonas, leave('2026-03-01'));
  expect(await ids(head)).toEqual([[yonas, abel].sort()]);
  expect((await pairsFor(officer))[0]!.needsStanding).toBe(true);
});

describe('what is planned', () => {
  test('is not shown to the officer, who joins the records all the same', async () => {
    const first = await memberOn('2026-02-01');
    const second = await memberOn('2026-03-01');
    const pair = { kept: first.id, merged: second.id };
    const before = (await comparisonOf(officer, pair.kept, pair.merged)).state;
    await record(head, second.id, leave('2026-06-01'), move(YOUTH, '2026-07-01'));

    const seen = await comparisonOf(officer, pair.kept, pair.merged);
    expect(seen.state).toBe(before);
    expect(JSON.stringify(seen)).not.toMatch(/on_leave|2026-0[5-7]/);
    expect(JSON.stringify(await comparisonOf(head, pair.kept, pair.merged))).toMatch(/on_leave/);
    await join(officer, pair);

    expect(await periodsOf(head, pair.kept, 'status')).toEqual([
      ['active', '2026-02-01', '2026-05-31'],
      ['on_leave', '2026-06-01', null],
    ]);
    const sections = await periodsOf(head, pair.kept, 'section');
    expect(sections.at(-1)).toEqual([YOUTH, '2026-07-01', null]);
  });

  test('and called off stays on record, and the last plan can still be called off', async () => {
    const first = await memberOn('2026-02-01');
    const second = await memberOn('2026-03-01');
    await record(head, second.id, leave('2026-06-01'));
    await callOff(head, second.id, 'status', { reason: 'They will stay' });

    await join(officer, { kept: first.id, merged: second.id });

    const { items } = (await head.get(`/api/people/${first.id}/timeline`)).body;
    expect(items.find(({ value }: { value: string }) => value === 'on_leave')).toMatchObject({
      ...{ isReplaced: true, calledOff: { reason: 'They will stay' } },
    });
    expect(await periodsOf(head, first.id, 'status')).toEqual([['active', '2026-02-01', null]]);
  });

  test('can still be called off, and what was so before goes on', async () => {
    const first = await memberOn('2026-02-01');
    const second = await memberOn('2026-03-01');
    await record(head, first.id, leave('2026-07-01'));
    on('2026-03-02');
    // The later decision about the same person counts.
    await record(head, second.id, leave('2026-06-01'));
    await join(officer, { kept: first.id, merged: second.id });
    expect((await periodsOf(head, first.id, 'status')).at(-1)).toEqual([
      ...['on_leave', '2026-06-01', null],
    ]);

    await callOff(head, first.id, 'status', { reason: 'They will stay' });

    expect(await periodsOf(head, first.id, 'status')).toEqual([['active', '2026-02-01', null]]);
  });
});

describe('Sections', () => {
  const registeredOn = async (day: string, sectionId: string) => {
    on(day);
    return register(officer, { ...YONAS, sectionId });
  };

  test('that differ are for the officer to choose, if nobody decided them', async () => {
    const one = await registeredOn('2026-02-01', CHILDREN);
    const other = await registeredOn('2026-03-01', YOUTH);
    expect((await comparisonOf(officer, one, other)).outcome.sections).toHaveLength(2);
    const pair = { kept: one, merged: other };
    const without = await merge(officer, pair, { sectionOf: null });
    expect([without.status, without.body.fields[0].path]).toEqual([400, 'sectionOf']);

    await join(officer, pair, { sectionOf: other });

    expect(await periodsOf(officer, one, 'section')).toEqual([
      [CHILDREN, '2026-02-01', '2026-02-28'],
      [YOUTH, '2026-03-01', null],
    ]);
  });

  test('that an HR Head decided hold, whatever the officer sends', async () => {
    const one = await registeredOn('2026-02-01', CHILDREN);
    const other = await registeredOn('2026-02-01', CHILDREN);
    await record(head, other, move(YOUTH, '2026-02-01'));
    const { sections } = (await comparisonOf(officer, one, other)).outcome;
    expect(sections.map(({ of }) => of)).toEqual([other]);

    await join(officer, { kept: one, merged: other }, { sectionOf: one });

    expect((await periodsOf(officer, one, 'section')).at(-1)![0]).toBe(YOUTH);
  });
});

test('nothing but the ids of both people is told by the log', async () => {
  const [first, second] = [await memberOn('2026-02-01'), await memberOn('2026-03-01')];
  await record(head, first.id, leave('2026-03-01'));
  await saysRight(head, first.id, second.id);
  const [entry] = await auditEntries(system, 'membership.standing_chosen');
  expect(entry!.changes).toEqual({
    ...{ isRight: { sensitive: true }, reason: { sensitive: true } },
  });
  expect((await compare(officer, first.id, crypto.randomUUID())).status).toBe(404);
});
