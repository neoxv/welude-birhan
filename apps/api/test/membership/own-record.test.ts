import { describe, expect } from 'vitest';
import { auditEntries } from '../support/audit.ts';
import { signInAsPerson } from '../support/decisions.ts';
import { registerWithGuardian } from '../support/family.ts';
import {
  file,
  fileForm,
  FIRST_SEMESTER,
  membershipOf,
  PERMANENT_FORM,
  registerMember,
  standingOf,
} from '../support/membership.ts';
import { HANA, register, YONAS } from '../support/people.ts';
import { test } from '../support/test.ts';
import { signInWith } from '../support/users.ts';

/** Nobody files a Form for the person that their account is or was linked to: another officer does. */

describe.each([{ isStill: true }, { isStill: false }])('linked still: $isStill', ({ isStill }) => {
  test.for(['records_officer', 'hr_officer'] as const)(
    'the %s files no Form for themselves',
    async (role, { system }) => {
      const helper = await signInWith(system, { role: 'records_officer' });
      const me = (await registerMember(helper, YONAS, FIRST_SEMESTER)).id;
      const officer = await signInAsPerson(system, me, { role }, isStill);
      const before = await standingOf(helper, me);

      expect(await membershipOf(officer, me)).toMatchObject({ canFile: [], isOwn: true });
      const { status, body } = await file(officer, me, PERMANENT_FORM);

      expect([status, body.code]).toEqual([403, 'app.own_record']);
      expect(await standingOf(helper, me)).toEqual(before);
      expect(await auditEntries(system, 'identity.access_refused')).toMatchObject([
        { person_id: me, details: { needed: ['people.register'] } },
      ]);
      // For anyone else they may, and anyone else may for them.
      expect(await membershipOf(helper, me)).toMatchObject({
        ...{ canFile: ['permanent'], isOwn: false },
      });
      await fileForm(
        officer,
        await register(helper, { ...YONAS, givenName: 'Abel' }),
        PERMANENT_FORM,
      );
      await fileForm(helper, me, PERMANENT_FORM);
    },
  );
});

test('nor by registering themselves, when they are on record only as a guardian', async ({
  system,
}) => {
  const helper = await signInWith(system, { role: 'records_officer' });
  const { guardian: me } = await registerWithGuardian(helper, HANA);
  const officer = await signInAsPerson(system, me, { role: 'records_officer' });
  const newcomer = { ...YONAS, onRecordAs: me, form: PERMANENT_FORM };

  const { status, body } = await officer.post('/api/members', newcomer);

  expect([status, body.code]).toEqual([403, 'app.own_record']);
  expect(await standingOf(helper, me)).toMatchObject({ isLearner: false, memberNumber: null });
});
