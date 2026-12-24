import type { SessionPeople } from '@wbssms/shared/attendance';
import { expect } from 'vitest';
import {
  attendanceAt,
  closeSession,
  correct,
  createProgram,
  openSession,
} from '../support/attendance.ts';
import { signInAsPerson } from '../support/decisions.ts';
import { PERMANENT_FORM, registerMember } from '../support/membership.ts';
import { YONAS } from '../support/people.ts';
import { test } from '../support/test.ts';
import { signInWith, YOUTH } from '../support/users.ts';

test.for([{ isStill: true }, { isStill: false }])(
  'nobody corrects their own attendance (still linked: $isStill)',
  async ({ isStill }, { system }) => {
    const helper = await signInWith(system, { role: 'hr_officer' });
    const me = (await registerMember(helper, YONAS, PERMANENT_FORM)).id;
    const abel = { ...YONAS, givenName: 'Abel' };
    const other = (await registerMember(helper, abel, PERMANENT_FORM)).id;
    const officer = await signInAsPerson(system, me, { role: 'hr_officer' }, isStill);
    const id = await openSession(helper, await createProgram(system, 'Bible study', [YOUTH]));
    await closeSession(helper, id);

    const { status, body } = await correct(officer, id, me, 'present');

    expect([status, body.code]).toEqual([403, 'app.own_record']);
    expect(await attendanceAt(helper, id)).toEqual({ Abel: 'absent', Yonas: 'absent' });
    const shown = (await officer.get(`/api/attendance/sessions/${id}/people`)).body;
    expect(
      (shown as SessionPeople).items.map(({ person, corrections }) => [
        person.id,
        corrections?.isOwn,
      ]),
    ).toEqual([
      [other, false],
      [me, true],
    ]);
    expect((await correct(officer, id, other, 'present')).status).toBe(204);
    expect((await correct(helper, id, me, 'present')).status).toBe(204);
  },
);
