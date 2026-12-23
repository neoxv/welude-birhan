import { expect } from 'vitest';
import { auditEntries } from '../support/audit.ts';
import {
  CHILD_FORM,
  CLERGY_FORM,
  fileForm,
  registerMember,
  TRANSFER,
} from '../support/membership.ts';
import { HANA, YONAS } from '../support/people.ts';
import { test } from '../support/test.ts';
import { signInWith } from '../support/users.ts';

test('each Form is logged with what followed from it, but not what is on the papers', async ({
  system,
}) => {
  const officer = await signInWith(system, { role: 'records_officer' });
  const { id } = await registerMember(officer, YONAS, { ...TRANSFER, oldPaperId: '88/A' });
  await fileForm(officer, id, CLERGY_FORM);

  const [first, second] = await auditEntries(system, 'membership.form_filed');
  const hidden = { sensitive: true };
  expect(first).toMatchObject({
    actor_id: (await officer.get('/api/session')).body.user.id,
    record_type: 'membership.form',
    person_id: id,
    details: {},
  });
  expect(first!.changes).toEqual({
    type: { old: null, new: 'temporary' },
    memberNumber: { old: null, new: 'Y190001' },
    joinedOn: { old: null, new: '2026-12-20' },
    category: { old: null, new: 'candidate' },
    status: { old: null, new: 'probation' },
    probationEndsOn: { old: null, new: '2027-03-19' },
    oldPaperId: hidden,
    formerSchool: hidden,
    letterReference: hidden,
  });
  expect(second!.changes).toEqual({
    type: { old: null, new: 'permanent' },
    category: { old: 'candidate', new: 'regular' },
    probationEndsOn: { old: '2027-03-19', new: '2027-06-17' },
    completionVerified: { old: null, new: true },
    believerDeclared: { old: null, new: true },
    bylawsAccepted: { old: null, new: true },
    churchEducation: hidden,
  });
});

test('the audit log names people by their Member Number, and finds them by it', async ({
  system,
}) => {
  const officer = await signInWith(system, { role: 'records_officer' });
  const { id } = await registerMember(officer, HANA, CHILD_FORM);
  const almaz = await system.signInAsAdministrator();
  await almaz.patch('/api/settings/member-number-format', { separator: 'hyphen' });
  const { id: second } = await registerMember(officer, HANA, CHILD_FORM);
  const auditor = await signInWith(system, { role: 'auditor' });
  const search = async (person: string) => {
    const { body } = await auditor.get(
      `/api/audit-log/entries?${new URLSearchParams({ person, action: 'membership.form_filed' })}`,
    );
    return body.items?.map((item: { person: unknown }) => item.person) ?? body.code;
  };

  // However it is written.
  for (const typed of ['C190001', 'c190001', 'C19-0001']) {
    expect(await search(typed)).toEqual([{ id, memberNumber: 'C190001' }]);
  }
  expect(await search('c190002')).toEqual([{ id: second, memberNumber: 'C19-0002' }]);
  expect(await search('C190003')).toBe('audit.person_not_found');
});
