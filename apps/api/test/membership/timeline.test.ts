import type { Role } from '@wbssms/shared/identity';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { auditEntries } from '../support/audit.ts';
import type { TestClient } from '../support/client.ts';
import {
  activation,
  answerTo,
  callOff,
  leave,
  move,
  readmission,
  record,
  signInAsHrHead,
  suspension,
  termination,
  terminationReason,
} from '../support/decisions.ts';
import {
  CHILD_FORM,
  CLERGY_FORM,
  FIRST_SEMESTER,
  fileForm,
  registerMember,
  TRANSFER,
} from '../support/membership.ts';
import { HANA, register, YONAS } from '../support/people.ts';
import { JUNIORS } from '../support/settings.ts';
import { startTestSystem, type TestSystem } from '../support/system.ts';
import { CHILDREN, signInWith, YOUTH } from '../support/users.ts';

/** What the timeline says to whom, and what the audit log does not say. */

const SECRET = 'Disturbed the choir after two warnings';
let system: TestSystem;
let officer: TestClient;
let head: TestClient;
let hana: string;
beforeAll(async () => {
  system = await startTestSystem({ now: '2026-12-01T09:00:00Z' });
  officer = await signInWith(system, { role: 'records_officer' });
  head = await signInAsHrHead(system);
  hana = (await registerMember(officer, HANA, CHILD_FORM)).id;
  system.clock.set('2026-12-20T09:00:00Z');
  await record(
    head,
    hana,
    leave('2026-12-05'),
    activation('2026-12-05'),
    suspension('2026-12-10', '2027-01-08'),
    {
      ...move(JUNIORS, '2026-12-20'),
      ...{ reason: 'Older than her group', decisionReference: 'MC/9' },
    },
    move(CHILDREN, '2026-12-20'),
  );
});
afterAll(() => system.stop());

const timelineOf = async (browser: TestClient, id: string) =>
  (await browser.get(`/api/people/${id}/timeline`)).body.items;

const nothing = {
  ...{ terminationReasonId: null, reason: null, decisionReference: null, letterReference: null },
};
const plain = {
  ...{ isReplaced: false, isAutomatic: false, form: null, decision: null, calledOff: null },
};

test('it shows Status, Category and Section with reasons and references, the latest first', async () => {
  const items = await timelineOf(head, hana);

  expect(items.map((item: object) => ({ ...item, id: undefined }))).toEqual([
    {
      ...{ ...plain, kind: 'status', value: 'active', startsOn: '2027-01-09', endsOn: null },
      isAutomatic: true,
    },
    {
      ...{ ...plain, kind: 'section', value: CHILDREN, startsOn: '2026-12-20', endsOn: null },
      decision: nothing,
    },
    {
      ...{ ...plain, kind: 'section', value: JUNIORS, startsOn: '2026-12-20', endsOn: null },
      isReplaced: true,
      decision: { ...nothing, reason: 'Older than her group', decisionReference: 'MC/9' },
    },
    {
      ...{ ...plain, kind: 'status', value: 'suspended' },
      ...{ startsOn: '2026-12-10', endsOn: '2027-01-08' },
      decision: { ...nothing, reason: SECRET, decisionReference: 'MC/31/2019' },
    },
    {
      ...{ ...plain, kind: 'status', value: 'active' },
      ...{ startsOn: '2026-12-05', endsOn: '2026-12-09', decision: nothing },
    },
    {
      ...{ ...plain, kind: 'status', value: 'on_leave', startsOn: '2026-12-05', endsOn: null },
      ...{ isReplaced: true, decision: nothing },
    },
    {
      ...{ ...plain, kind: 'status', value: 'active', form: 'child' },
      ...{ startsOn: '2026-12-01', endsOn: '2026-12-04' },
    },
    {
      ...{ ...plain, kind: 'category', value: 'child', form: 'child' },
      ...{ startsOn: '2026-12-01', endsOn: null },
    },
    {
      ...{ ...plain, kind: 'section', value: CHILDREN },
      ...{ startsOn: '2026-12-01', endsOn: '2026-12-19' },
    },
  ]);
});

test('it shows why someone left and on what paper', async () => {
  const { id } = await registerMember(officer, YONAS, TRANSFER);
  await record(head, id, {
    ...(await termination(head, '2026-12-20', 'transfer_out')),
    ...{ letterReference: ' L/7 ', reason: 'Moved to Adama' },
  });

  const [left] = await timelineOf(head, id);

  expect(left).toMatchObject({ value: 'terminated', startsOn: '2026-12-20', endsOn: null });
  expect(left.decision).toEqual({
    terminationReasonId: await terminationReason(head, 'transfer_out'),
    ...{ reason: 'Moved to Adama', decisionReference: 'MC/33/2019', letterReference: 'L/7' },
  });
});

test('references may be in any script, and reasons are in English', async () => {
  const { id } = await registerMember(officer, HANA, CHILD_FORM);
  const amharic = String.fromCodePoint(0x1225, 0x12a0);

  await record(head, id, { ...leave('2026-12-20'), decisionReference: `${amharic}/12/2019` });
  expect(await answerTo(head, id, { ...activation('2026-12-20'), reason: amharic })).toEqual([
    400,
    'app.invalid_request',
  ]);

  expect((await timelineOf(head, id))[0].decision.decisionReference).toBe(`${amharic}/12/2019`);
});

test('what follows a Form by itself is not taken for a Form', async () => {
  const { id } = await registerMember(officer, YONAS, FIRST_SEMESTER);
  await fileForm(officer, id, CLERGY_FORM);

  const statuses = (await timelineOf(head, id))
    .filter(({ kind }: { kind: string }) => kind === 'status')
    .map((item: Record<string, unknown>) => [item.value, item.form, item.isAutomatic]);

  expect(statuses).toEqual([
    ['active', null, true],
    ['probation', 'permanent', false],
    ['probation', 'temporary', false],
  ]);
});

test('a Learner has a timeline of Sections', async () => {
  const learner = await register(officer, HANA);

  expect(await timelineOf(officer, learner)).toMatchObject([
    { kind: 'section', value: CHILDREN, startsOn: '2026-12-20' },
  ]);
});

describe('each role', () => {
  const views = async () =>
    (await auditEntries(system, 'membership.decision_details_viewed')).length;

  test.each([
    { role: 'system_administrator', seesDetails: false },
    { role: 'records_officer', seesDetails: false },
    { role: 'hr_officer', seesDetails: true },
    { role: 'hr_officer', sectionId: CHILDREN, seesDetails: true },
    { role: 'hr_head', seesDetails: true },
    { role: 'section_head', sectionId: CHILDREN, seesDetails: false },
  ] as { role: Role; sectionId?: string; seesDetails: boolean }[])(
    '$role in $sectionId sees the periods, and with details: $seesDetails',
    async ({ role, sectionId, seesDetails }) => {
      const browser = await signInWith(system, { role, ...(sectionId && { sectionId }) });
      const before = await views();

      const { status, body } = await browser.get(`/api/people/${hana}/timeline`);

      expect(status).toBe(200);
      expect(body.items).toHaveLength(seesDetails ? 9 : 7);
      expect(body.items).toContainEqual(
        expect.objectContaining({ value: 'suspended', startsOn: '2026-12-10' }),
      );
      expect(body.items.every((item: object) => 'decision' in item === seesDetails)).toBe(true);
      const text = JSON.stringify(body);
      for (const detail of [SECRET, 'MC/31/2019', 'Older than her group']) {
        expect(text.includes(detail)).toBe(seesDetails);
      }
      expect(await views()).toBe(before + (seesDetails ? 1 : 0));
      // Nor is there another way to them.
      const others = [`/api/people/${hana}`, `/api/people/${hana}/membership`, '/api/people'];
      for (const path of others) {
        expect(JSON.stringify((await browser.get(path)).body)).not.toContain('MC/31/2019');
      }
    },
  );

  test.each([
    { role: 'attendance_operator' },
    { role: 'auditor' },
    { role: 'section_head', sectionId: YOUTH },
    { role: 'hr_officer', sectionId: YOUTH },
  ] as { role: Role; sectionId?: string }[])('$role in $sectionId sees nothing', async (grant) => {
    const browser = await signInWith(system, grant);
    const { status, body } = await browser.get(`/api/people/${hana}/timeline`);
    expect([status, body.code]).toEqual([403, 'app.no_access']);
  });

  test('a view is not logged where there is nothing to hide', async () => {
    const learner = await register(officer, YONAS);
    const before = await views();
    await timelineOf(head, learner);
    expect(await views()).toBe(before);
  });
});

test('the audit log says that something was decided, and never of which kind', async () => {
  const { id } = await registerMember(officer, HANA, CHILD_FORM);
  const before = (await auditEntries(system)).length;
  await record(
    head,
    id,
    {
      ...(await termination(head, '2026-12-20', 'transfer_out')),
      ...{ reason: SECRET, letterReference: 'L/8' },
    },
    readmission('2026-12-20', '2027-01-08'),
    { ...move(JUNIORS, '2026-12-20'), reason: SECRET, decisionReference: 'MC/77' },
    leave('2027-01-10'),
  );
  await callOff(head, id, 'status', { reason: SECRET });

  const entries = (await auditEntries(system)).slice(before);
  expect(entries).toHaveLength(5);
  for (const { action, record_type, person_id, changes, details } of entries) {
    expect({ action, record_type, person_id, changes, details }).toEqual({
      ...{ action: 'membership.decision_recorded', record_type: 'membership.decision' },
      ...{ person_id: id, changes: { decision: { sensitive: true } }, details: {} },
    });
  }
  // An entry that named the plan again would tell that it was called off.
  expect(new Set(entries.map(({ record_id }) => record_id)).size).toBe(5);
});

test('the application cannot change a decision once it is recorded', async () => {
  const application = new pg.Client({ connectionString: system.database.applicationUrl });
  await application.connect();
  try {
    const change = application.query('UPDATE membership.decision SET reason = NULL');
    await expect(change).rejects.toMatchObject({ code: '42501' });
  } finally {
    await application.end();
  }
});
