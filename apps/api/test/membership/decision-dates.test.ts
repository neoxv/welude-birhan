import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import { daysAfter } from '@wbssms/shared/calendar';
import { whileChangesWait } from '../support/audit.ts';
import type { TestClient } from '../support/client.ts';
import {
  activation,
  answerTo,
  decide,
  leave,
  periodsOf,
  possible,
  readmission,
  record,
  signInAsHrHead,
  suspension,
  termination,
} from '../support/decisions.ts';
import { ExampleImportModule } from '../support/example-import.ts';
import {
  CHILD_FORM,
  CLERGY_FORM,
  file,
  FIRST_SEMESTER,
  PERMANENT_FORM,
  registerMember,
  standingOf,
  TRANSFER,
} from '../support/membership.ts';
import { bornOn, register, YONAS } from '../support/people.ts';
import { startTestSystem, type TestSystem } from '../support/system.ts';
import { signInWith } from '../support/users.ts';

/**
 * From which days decisions can count. They are made on paper, so often recorded later. Yonas joined
 * on 1 December 2026 and has been Active since; it is 20 December.
 */

const JOINED = '2026-12-01';
const TODAY = '2026-12-20';
let system: TestSystem;
let officer: TestClient;
let head: TestClient;
let yonas: string;
beforeEach(async () => {
  system = await startTestSystem({ now: `${JOINED}T09:00:00Z`, modules: [ExampleImportModule] });
  officer = await signInWith(system, { role: 'records_officer' });
  head = await signInAsHrHead(system);
  yonas = (await registerMember(officer, YONAS, PERMANENT_FORM)).id;
  system.clock.set(`${TODAY}T09:00:00Z`);
});
afterEach(() => system.stop());

/** Someone who joined with this Form on a day in the past. */
async function imported(joinedOn: string, form: object, person: object): Promise<string> {
  const personId = await register(officer, person);
  const rows = [{ personId, joinedOn, form }];
  expect((await officer.post('/api/example-import', { rows })).status).toBe(201);
  return personId;
}

const statuses = () => periodsOf(head, yonas, 'status');
const statusOn = async (day: string) => {
  system.clock.set(`${day}T09:00:00Z`);
  return (await standingOf(officer, yonas)).status;
};

describe('an end that is known', () => {
  test.each([
    ['on_leave', leave('2026-12-20', '2027-01-08')],
    ['suspended', suspension('2026-12-20', '2027-01-08')],
  ])('brings a Member who is %s back to Active on the next day', async (status, decision) => {
    await record(head, yonas, decision);

    expect(await statusOn('2027-01-08')).toBe(status);
    // The first minute of the next day in Addis Ababa, without a job that has run.
    system.clock.set('2027-01-08T21:00:00Z');
    expect((await standingOf(officer, yonas)).status).toBe('active');
    expect(await statuses()).toEqual([
      ['active', '2026-12-01', '2026-12-19'],
      [status, '2026-12-20', '2027-01-08'],
      ['active', '2027-01-09', null],
    ]);
  });

  test('may be over when it is recorded, and may be the first day', async () => {
    await record(head, yonas, leave('2026-12-05', '2026-12-05'));

    expect((await standingOf(officer, yonas)).status).toBe('active');
    expect(await statuses()).toEqual([
      ['active', '2026-12-01', '2026-12-04'],
      ['on_leave', '2026-12-05', '2026-12-05'],
      ['active', '2026-12-06', null],
    ]);
  });

  test('is at most 5 years ahead', async () => {
    // 11 Tahsas 2024 and the day after it.
    const [last, tooLate] = ['2031-12-21', '2031-12-22'] as const;
    for (const decision of [leave(TODAY, tooLate), suspension('2027-06-01', '2208-12-31')]) {
      const { status, body } = await decide(head, yonas, decision);
      expect([status, body.code, body.fields[0].path]).toEqual([
        ...[400, 'membership.ends_too_late', 'endsOn'],
      ]);
    }
    await record(head, yonas, leave(TODAY, last));
    expect((await statuses()).at(-1)).toEqual(['active', '2031-12-22', null]);
    await record(head, yonas, await termination(head, TODAY));
    expect(await answerTo(head, yonas, readmission(TODAY, tooLate))).toEqual([
      400,
      'membership.ends_too_late',
    ]);
  });

  test('is not before the first day', async () => {
    for (const decision of [leave(TODAY, '2026-12-19'), suspension(TODAY, '2026-12-19')]) {
      expect(await answerTo(head, yonas, decision)).toEqual([400, 'membership.ends_before_start']);
    }
    await record(head, yonas, await termination(head, TODAY));
    expect(await answerTo(head, yonas, readmission(TODAY, '2026-12-19'))).toEqual([
      400,
      'membership.ends_before_start',
    ]);
  });
});

describe('what was recorded with an end', () => {
  test('is corrected on both sides by an early return', async () => {
    await record(head, yonas, leave('2026-12-10', '2027-01-08'), activation('2026-12-15'));

    expect(await statuses()).toEqual([
      ['active', '2026-12-01', '2026-12-09'],
      ['on_leave', '2026-12-10', '2026-12-14'],
      ['active', '2026-12-15', null],
    ]);
  });

  test('is corrected although the end has passed', async () => {
    await record(head, yonas, leave('2026-12-05', '2026-12-15'), activation('2026-12-11'));

    expect(await statuses()).toEqual([
      ['active', '2026-12-01', '2026-12-04'],
      ['on_leave', '2026-12-05', '2026-12-10'],
      ['active', '2026-12-11', null],
    ]);
  });

  test.each([
    ['with', '2027-03-01'],
    ['without', null],
  ])('is corrected by a suspension during a leave %s an end', async (_, endsOn) => {
    await record(head, yonas, leave('2026-12-10', endsOn), suspension(TODAY, '2027-01-08'));

    // The leave does not go on after the suspension. If it should, it is recorded again.
    expect(await statuses()).toEqual([
      ['active', '2026-12-01', '2026-12-09'],
      ['on_leave', '2026-12-10', '2026-12-19'],
      ['suspended', '2026-12-20', '2027-01-08'],
      ['active', '2027-01-09', null],
    ]);
    await record(head, yonas, leave('2027-01-09', '2027-03-01'));
    expect(await statusOn('2027-01-09')).toBe('on_leave');
  });

  test('goes on from the day after it when a leave is made longer', async () => {
    await record(head, yonas, leave('2026-12-10', '2027-01-08'), leave('2027-01-09', '2027-01-31'));

    expect(await statuses()).toEqual([
      ['active', '2026-12-01', '2026-12-09'],
      ['on_leave', '2026-12-10', '2027-01-08'],
      ['on_leave', '2027-01-09', '2027-01-31'],
      ['active', '2027-02-01', null],
    ]);
  });

  test('ends with a termination', async () => {
    await record(
      head,
      yonas,
      leave('2026-12-10', '2027-01-08'),
      await termination(head, '2026-12-12'),
    );

    expect(await statuses()).toEqual([
      ['active', '2026-12-01', '2026-12-09'],
      ['on_leave', '2026-12-10', '2026-12-11'],
      ['terminated', '2026-12-12', null],
    ]);
    expect(await statusOn('2027-01-09')).toBe('terminated');
  });
});

describe('the first day', () => {
  test('is not before the Membership began', async () => {
    for (const decision of [leave('2026-11-30'), await termination(head, '2020-01-01')]) {
      const { status, body } = await decide(head, yonas, decision);
      expect([status, body.code, body.fields[0].path]).toEqual([
        ...[400, 'membership.before_joining', 'startsOn'],
      ]);
    }
    expect(await possible(head, yonas, '2026-11-30')).toMatchObject({
      statuses: [],
      earliest: { status: JOINED },
    });
    expect(await answerTo(head, yonas, leave(JOINED))).toEqual([204]);
  });

  test('is not before a change that has begun', async () => {
    await record(head, yonas, leave('2026-12-10'), suspension('2026-12-15', '2026-12-17'));
    const before = await statuses();

    // Neither within what it replaced, nor before that. That it is over by now does not matter.
    for (const day of ['2026-12-14', '2026-12-05']) {
      expect(await answerTo(head, yonas, await termination(head, day))).toEqual([
        409,
        'membership.later_change',
      ]);
      expect(await possible(head, yonas, day)).toMatchObject({
        statuses: [],
        earliest: { status: '2026-12-15' },
      });
    }
    expect(await statuses()).toEqual(before);
    expect(await answerTo(head, yonas, await termination(head, '2026-12-15'))).toEqual([204]);
  });

  test('may be that of the last change, which then stays on record without a day', async () => {
    await record(head, yonas, leave('2026-12-10'), activation('2026-12-10'));

    expect(await statuses()).toEqual([
      ['active', '2026-12-01', '2026-12-09'],
      ['active', '2026-12-10', null],
    ]);
    const { items } = (await head.get(`/api/people/${yonas}/timeline`)).body;
    expect(items.filter(({ isReplaced }: { isReplaced: boolean }) => isReplaced)).toMatchObject([
      { value: 'on_leave', startsOn: '2026-12-10', endsOn: null },
    ]);
  });

  test('may be up to a year ahead, and nothing changes until then', async () => {
    // 11 Tahsas 2020 and the day after it.
    expect(await answerTo(head, yonas, leave('2027-12-22'))).toEqual([
      400,
      'membership.too_far_ahead',
    ]);
    expect((await possible(head, yonas, '2027-12-22')).statuses).toEqual([]);
    await record(head, yonas, leave('2027-12-21'));

    expect((await standingOf(officer, yonas)).status).toBe('active');
    expect(await statusOn('2027-12-20')).toBe('active');
    expect(await statusOn('2027-12-21')).toBe('on_leave');
  });
});

test('a change that has not begun gives way to one for an earlier day, and is announced', async () => {
  await record(head, yonas, leave('2027-01-10', '2027-02-10'));
  expect((await possible(head, yonas, TODAY)).replaces).toEqual({
    status: '2027-01-10',
    category: null,
    section: null,
  });
  // From the leave itself, or after it, nothing would be replaced.
  for (const day of ['2027-01-10', '2027-01-20', '2027-03-01']) {
    expect((await possible(head, yonas, day)).replaces.status).toBeNull();
  }

  await record(head, yonas, await termination(head, TODAY, 'death'));

  expect(await statuses()).toEqual([
    ['active', '2026-12-01', '2026-12-19'],
    ['terminated', '2026-12-20', null],
  ]);
  expect(await statusOn('2027-01-15')).toBe('terminated');
});

describe('a Form', () => {
  test.each([
    ['', PERMANENT_FORM, 'active'],
    [' of a deacon', CLERGY_FORM, 'probation'],
  ])('%s does not call off a termination that is still to come', async (_, form, status) => {
    const { id } = await registerMember(officer, YONAS, FIRST_SEMESTER);
    await record(head, id, await termination(head, '2027-01-10'));

    expect((await file(officer, id, form)).status).toBe(201);

    expect(await standingOf(officer, id)).toMatchObject({
      ...{ category: 'regular', status },
    });
    system.clock.set('2027-01-10T09:00:00Z');
    expect((await standingOf(officer, id)).status).toBe('terminated');
  });

  test('is not followed by a termination from before it, but by a leave on paper that came late', async () => {
    const id = await imported('2020-01-10', CHILD_FORM, bornOn(YONAS, '2008-06-01'));
    expect((await file(officer, id, PERMANENT_FORM)).status).toBe(201);

    expect(await possible(head, id, '2026-12-19')).toMatchObject({
      statuses: ['on_leave', 'suspended'],
      earliestTermination: TODAY,
    });
    expect(await answerTo(head, id, await termination(head, '2026-12-19'))).toEqual([
      409,
      'membership.category_changed_later',
    ]);
    await record(head, id, leave('2026-06-01', '2026-07-01'), await termination(head, TODAY));
  });

  test('does not undo the end of a readmission that was recorded from its day on', async () => {
    const { id } = await registerMember(officer, YONAS, TRANSFER);
    system.clock.set('2027-01-20T09:00:00Z');
    expect((await file(officer, id, PERMANENT_FORM)).status).toBe(201);
    // Neither the Status nor the Category can change from before the Form any more.
    expect(await answerTo(head, id, await termination(head, '2027-01-05'))).toEqual([
      409,
      'membership.later_change',
    ]);

    await record(
      head,
      id,
      await termination(head, '2027-01-20'),
      readmission('2027-01-20', '2027-01-25'),
    );

    expect((await periodsOf(head, id, 'status')).slice(-2)).toEqual([
      ['probation', '2027-01-20', '2027-01-25'],
      ['active', '2027-01-26', null],
    ]);
  });

  test('that is imported makes nobody Regular on a day on which they had left', async () => {
    const id = await imported('2020-01-10', CHILD_FORM, bornOn(YONAS, '2005-06-01'));
    await record(
      head,
      id,
      await termination(head, '2026-12-05'),
      readmission('2026-12-10', '2026-12-12'),
    );
    const commit = async (joinedOn: string) => {
      const rows = [{ personId: id, joinedOn, form: PERMANENT_FORM }];
      const { status, body } = await officer.post('/api/example-import', { rows });
      return [status, body.code];
    };

    expect(await commit('2026-12-07')).toEqual([409, 'membership.terminated']);
    expect(await commit('2026-12-04')).toEqual([201, undefined]);
  });

  test('that is imported follows the same rule for its day', async () => {
    const { id } = await registerMember(officer, YONAS, FIRST_SEMESTER);
    system.clock.set('2027-01-20T09:00:00Z');
    await record(head, id, await termination(head, '2027-01-05'), readmission('2027-01-10'));
    const commit = async (joinedOn: string) => {
      const rows = [{ personId: id, joinedOn, form: PERMANENT_FORM }];
      const { status, body } = await officer.post('/api/example-import', { rows });
      return [status, body.code];
    };

    expect(await commit('2027-01-09')).toEqual([409, 'membership.later_change']);
    expect(await commit('2027-01-10')).toEqual([201, undefined]);
    expect(await periodsOf(head, id, 'status')).toEqual([
      ['probation', '2026-12-20', '2027-01-04'],
      ['terminated', '2027-01-05', '2027-01-09'],
      ['active', '2027-01-10', null],
    ]);
  });
});

test('whatever is recorded in whatever order, there is one Status on every day', async () => {
  // The same "random" numbers in every run.
  let seed = 15;
  const upTo = (limit: number) => {
    seed = (seed * 48_271) % 2_147_483_647;
    return seed % limit;
  };
  const end = await termination(head, TODAY);
  const answers = new Set<number>();
  let before = await statuses();
  for (let step = 0; step < 80; step++) {
    const day = daysAfter(JOINED, upTo(60) - 2);
    const last = daysAfter(day, upTo(25) - 1);
    const decision = [
      activation(day),
      leave(day),
      leave(day, last),
      suspension(day, last),
      { ...end, startsOn: day },
      readmission(day),
      readmission(day, last),
    ][upTo(7)]!;

    const { status } = await decide(head, yonas, decision);

    answers.add(status);
    const after = await statuses();
    if (status !== 204) expect(after).toEqual(before);
    expect(after[0]![1]).toBe(JOINED);
    expect(after.at(-1)![2]).toBeNull();
    for (const [index, [, , endsOn]] of after.slice(0, -1).entries()) {
      expect(after[index + 1]![1]).toBe(daysAfter(endsOn as string, 1));
    }
    before = after;
    if (step % 8 === 7) system.clock.advance({ days: 3 });
  }
  expect(answers).toEqual(new Set([204, 400, 409]));
});

describe('of two changes at the same moment, the second is judged by the first', () => {
  test('the same leave is recorded once', async () => {
    const answers = await whileChangesWait(system, 2, () => [
      answerTo(head, yonas, leave(TODAY)),
      answerTo(head, yonas, leave(TODAY)),
    ]);

    expect(answers.sort()).toEqual([[204], [409, 'membership.status_not_possible']]);
  });

  test('nobody comes back from a leave after a termination', async () => {
    await record(head, yonas, leave('2026-12-10'));
    const end = await termination(head, TODAY);

    const answers = await whileChangesWait(system, 2, (waiting) => [
      answerTo(head, yonas, end),
      waiting(1).then(() => answerTo(head, yonas, activation(TODAY))),
    ]);

    expect(answers).toEqual([[204], [409, 'membership.status_not_possible']]);
  });

  test('a Form does not follow a termination', async () => {
    const { id } = await registerMember(officer, YONAS, FIRST_SEMESTER);
    const end = await termination(head, TODAY);

    const answers = await whileChangesWait(system, 2, (waiting) => [
      answerTo(head, id, end),
      waiting(1).then(async () => {
        const { status, body } = await file(officer, id, PERMANENT_FORM);
        return [status, body.code];
      }),
    ]);

    expect(answers).toEqual([[204], [409, 'membership.terminated']]);
  });
});

test.each(['1900-01-01', '2208-12-31'])(
  'nothing can be decided for %s, but asking is fine',
  async (on) => {
    await record(
      head,
      yonas,
      leave('2026-12-10', '2027-01-10'),
      await termination(head, '2027-02-01'),
    );

    const answer = await head.get(`/api/people/${yonas}/decisions?on=${on}`);

    expect(answer.status).toBe(200);
    expect(answer.body).toMatchObject({ statuses: [], categories: [], sections: [] });
  },
);
