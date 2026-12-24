import { dateInAddisAbaba, daysAfter } from '@wbssms/shared/calendar';
import { Category, type Status } from '@wbssms/shared/standing';
import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import type { TestClient } from '../support/client.ts';
import {
  activation,
  answerTo,
  callingOff,
  decide,
  leave,
  move,
  periodsOf,
  possible,
  readmission,
  signInAsHrHead,
  suspension,
  termination,
  toSpecialRegular,
} from '../support/decisions.ts';
import { ExampleImportModule } from '../support/example-import.ts';
import {
  CHILD_FORM,
  CLERGY_FORM,
  file,
  FIRST_SEMESTER,
  HONORARY_FORM,
  PERMANENT_FORM,
  setCategory,
  setStatus,
  TRANSFER,
} from '../support/membership.ts';
import { bornOn, HANA, register, YONAS } from '../support/people.ts';
import { startTestSystem, type TestSystem } from '../support/system.ts';
import { CHILDREN, signInWith, YOUTH } from '../support/users.ts';

/** What must be true whatever is decided, on whatever day and in whatever order. */

const TODAY = '2026-12-20';
let system: TestSystem;
let officer: TestClient;
let head: TestClient;
beforeEach(async () => {
  system = await startTestSystem({ modules: [ExampleImportModule] });
  officer = await signInWith(system, { role: 'records_officer' });
  head = await signInAsHrHead(system);
});
afterEach(() => system.stop());

async function imported(person: object, joinedOn: string, form: object): Promise<string> {
  const personId = await register(officer, person);
  const rows = [{ personId, joinedOn, form }];
  expect((await officer.post('/api/example-import', { rows })).status).toBe(201);
  return personId;
}

/** The table of the spec. */
const allowed: Record<Status, Status[]> = {
  probation: ['active', 'terminated'],
  active: ['on_leave', 'suspended', 'terminated'],
  on_leave: ['active', 'suspended', 'terminated'],
  suspended: ['active', 'terminated'],
  terminated: ['probation'],
};
const formOf: Record<Category, object> = {
  child: CHILD_FORM,
  candidate: FIRST_SEMESTER,
  regular: PERMANENT_FORM,
  special_regular: PERMANENT_FORM,
  honorary: HONORARY_FORM,
};

describe('the table of the spec holds today, in the past and for a day ahead', () => {
  test.each(Category.options)('for %s', async (category) => {
    const statuses = Object.keys(allowed) as Status[];
    const end = await termination(head, TODAY);
    const id = await imported(
      category === 'child' ? HANA : bornOn(YONAS, '1990-01-01'),
      '2026-01-10',
      formOf[category],
    );
    if (category === 'special_regular') await setCategory(system, id, category, '2026-01-11');
    // Each Status begins later than the last, so that one person is enough for all.
    let from = '2026-02-01';
    for (const present of statuses) {
      await setStatus(system, id, present, from);
      for (const day of [from, TODAY, '2027-03-01']) {
        const offered = (await possible(head, id, day)).statuses;
        const expected = allowed[present].filter(
          // A Candidate owes a Permanent Form. And Probation lasts a day at least.
          (to) => to !== 'active' || present !== 'probation' || category !== 'candidate',
        );
        const isFirstDay = present === 'probation' && day === from;
        expect([...offered].sort(), `${present} on ${day}`).toEqual(
          expected.filter((to) => !isFirstDay || to !== 'active').sort(),
        );
        for (const to of statuses.filter((status) => !offered.includes(status))) {
          const decision = {
            probation: readmission(day),
            active: activation(day),
            on_leave: leave(day),
            suspended: suspension(day, daysAfter(day, 9)),
            terminated: { ...end, startsOn: day },
          }[to];
          expect((await answerTo(head, id, decision))[0], `${present} to ${to}`).toBe(409);
        }
      }
      from = daysAfter(from, 30);
    }
  });
});

test('there is one Status, Category and Section on every day, and nobody else sees a plan', async () => {
  // The same "random" numbers in every run.
  let seed = 23;
  const upTo = (limit: number) => {
    seed = (seed * 48_271) % 2_147_483_647;
    return seed % limit;
  };
  const people = [
    await imported(YONAS, '2026-12-01', FIRST_SEMESTER),
    await imported(YONAS, '2026-12-01', TRANSFER),
    await imported(YONAS, '2026-12-01', CLERGY_FORM),
    await imported(HANA, '2026-12-01', CHILD_FORM),
    // The 20 years as a Regular Member are over during the test.
    await imported(bornOn(YONAS, '1970-01-01'), '2006-12-28', PERMANENT_FORM),
  ];
  const end = await termination(head, TODAY);
  const today = () => dateInAddisAbaba(system.clock.now());

  const attempt = async (id: string) => {
    const day = daysAfter(today(), upTo(60) - 20);
    const last = daysAfter(day, upTo(25) - 1);
    const { planned } = await possible(head, id, today());
    const wanted = [
      ...[activation(day), leave(day), leave(day, last), suspension(day, last)],
      ...[{ ...end, startsOn: day }, readmission(day), readmission(day, last)],
      ...[toSpecialRegular(day), move(upTo(2) ? CHILDREN : YOUTH, day)],
      ...[PERMANENT_FORM, callingOff(planned[0]?.id ?? crypto.randomUUID())],
    ];
    const choice = wanted[upTo(wanted.length)]!;
    const { status, body } =
      'type' in choice ? await file(officer, id, choice) : await decide(head, id, choice);
    expect(status, JSON.stringify([choice, body])).toBeLessThan(500);
    return status;
  };

  const answers = new Set<number>();
  for (let step = 0; step < 120; step++) {
    const id = people[upTo(people.length)]!;
    // Now and then, two at the same moment.
    const steps = upTo(4) === 0 ? [attempt(id), attempt(id)] : [attempt(id)];
    for (const status of await Promise.all(steps)) answers.add(status);

    for (const kind of ['status', 'category', 'section'] as const) {
      const all = (await periodsOf(head, id, kind)) as Row[];
      const seen = (await periodsOf(officer, id, kind)) as Row[];
      for (const rows of [all, seen]) {
        expect(rows.at(-1)![2]).toBeNull();
        for (const [index, [, , endsOn]] of rows.slice(0, -1).entries()) {
          expect(rows[index + 1]![1]).toBe(daysAfter(endsOn!, 1));
        }
      }
      // Up to today, both see the same.
      const untilToday = (rows: Row[]) =>
        rows.filter(([, from]) => from <= today()).map(([value, from]) => [value, from]);
      expect(untilToday(seen)).toEqual(untilToday(all));
    }
    // One second before midnight in Addis Ababa, or at midnight.
    if (step % 6 === 5) {
      const time = upTo(2) ? '20:59:59' : '21:00:00';
      system.clock.set(`${daysAfter(today(), upTo(4))}T${time}Z`);
    }
  }
  expect(answers).toEqual(new Set([201, 204, 400, 409]));
}, 60_000);

type Row = [value: string, startsOn: string, endsOn: string | null];
