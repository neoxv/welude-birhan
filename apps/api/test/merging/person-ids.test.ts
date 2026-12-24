import { afterAll, beforeAll, expect, test } from 'vitest';
import { personIds } from '../../src/modules/merging/index.ts';
import { checkIn, createProgram, openSession } from '../support/attendance.ts';
import { linkAccount } from '../support/decisions.ts';
import { depart, takeBack } from '../support/departures.ts';
import { edit, editSpiritual } from '../support/editing.ts';
import { familyOf, guardedBy, tie } from '../support/family.ts';
import { fileForm, PERMANENT_FORM, registerMember } from '../support/membership.ts';
import { join } from '../support/merging.ts';
import { bornOn, HANA, register, YONAS } from '../support/people.ts';
import { queryAsOwner } from '../support/postgres.ts';
import { check, commit, decide, HANA_ROW, peopleFile, YONAS_ROW } from '../support/spreadsheets.ts';
import { startTestSystem, type TestSystem } from '../support/system.ts';
import { createUser, signInWith } from '../support/users.ts';

/** No place where the id of a Person is stored is forgotten by a merge. */

let system: TestSystem;
beforeAll(async () => {
  system = await startTestSystem();
});
afterAll(() => system.stop());

/** Ids that are of something else. If a new column is none of a Person, add it here. */
const OF_SOMETHING_ELSE = new Set([
  // Accounts, whose own link to a Person moves.
  ...['attendance.correction.corrected_by', 'attendance.record.recorded_by'],
  'attendance.session.entered_later_by',
  ...['audit.entry.actor_id', 'identity.linked_person.account_id', 'import.batch.uploaded_by'],
  ...['import.commit.committed_by', 'import.possible_duplicate.answered_by'],
  ...['people.detail_change.changed_by', 'people.spiritual_change.changed_by'],
  ...['people.merge.merged_by', 'merging.hr_head_answer.recorded_by'],
  'merging.hr_head_request.recorded_by',
  ...['membership.decision.recorded_by', 'membership.called_off.recorded_by'],
  'membership.correction.recorded_by',
  ...['people.section_period.decided_by', 'people.called_off_move.recorded_by'],
  ...['recorded_by', 'returned_by', 'mistaken_by'].map((column) => `people.departure.${column}`),
  // Sections, and items of the lists in the settings.
  ...['attendance.program.section_ids', 'attendance.record.section_id'],
  ...['identity.role_grant.section_id', 'people.section_period.section_id'],
  ...['membership.decision.termination_reason_id', 'people.family_tie.relationship_id'],
  ...['education_level_id', 'occupation_id', 'employment_id', 'skill_ids'].map(
    (column) => `people.person_record.${column}`,
  ),
  // Forms, decisions and moves.
  ...['membership.category_period.replaced_by', 'membership.status_period.replaced_by'],
  'people.section_period.replaced_by',
  ...['merging.hr_head_answer.seen', 'merging.hr_head_answer.planned'],
  'merging.hr_head_answer.by_the_other',
]);

test('every column that can hold the id of a Person says what a merge does with it', async () => {
  const columns = (await queryAsOwner(
    system.database,
    // A foreign key says itself what the id is of.
    `SELECT format('%s.%s.%s', n.nspname, c.relname, a.attname) AS name, target.relname AS target
     FROM pg_attribute a
     JOIN pg_class c ON c.oid = a.attrelid AND c.relkind = 'r'
     JOIN pg_namespace n ON n.oid = c.relnamespace
     LEFT JOIN pg_constraint f ON f.conrelid = c.oid AND f.contype = 'f' AND f.conkey = ARRAY[a.attnum]
     LEFT JOIN pg_class target ON target.oid = f.confrelid
     WHERE a.attnum > 0 AND NOT a.attisdropped AND a.attname <> 'id'
       AND a.atttypid IN ('uuid'::regtype, 'uuid[]'::regtype)
       AND n.nspname NOT IN ('pg_catalog', 'information_schema')`,
  )) as { name: string; target: string | null }[];
  const undeclared = columns
    .filter(({ target }) => target === null || target === 'person_record')
    .map(({ name }) => name)
    .filter((name) => !OF_SOMETHING_ELSE.has(name) && !Object.hasOwn(personIds, name));
  expect(undeclared).toEqual([]);
});

test('after a merge, the old id is only where it stays', async () => {
  const officer = await signInWith(system, { role: 'records_officer' });
  const hr = await signInWith(system, { role: 'hr_officer' });
  const adult = bornOn(YONAS, '1980-01-01');
  const { id: kept } = await registerMember(officer, adult, PERMANENT_FORM);
  const { id: earlier } = await registerMember(officer, adult, PERMANENT_FORM);
  // Of `earlier` there is one of everything.
  const merged = await register(officer, adult);
  await depart(hr, merged, '2026-12-20');
  await takeBack(hr, merged);
  await fileForm(officer, merged, PERMANENT_FORM);
  await join(officer, { kept: merged, merged: earlier });
  await edit(officer, merged, { placeOfBirth: 'Adama' });
  await editSpiritual(hr, merged, { confessorFather: 'Abba Gebre' }, null);
  const child = await register(officer, { ...HANA, ...guardedBy(merged) });
  const [{ id: tieId }] = (await familyOf(officer, child)).relatives;
  await officer.post(`/api/people/${child}/consents`, {
    ...{ tieId, method: 'spoken', givenOn: '2026-12-01' },
  });
  const parent = await register(officer, { ...adult, givenName: 'Abel' });
  await tie(officer, merged, 'Parent', parent);
  const [{ id: parentTie }] = (await familyOf(officer, merged)).relatives;
  await officer.post(`/api/people/${merged}/consents`, {
    ...{ tieId: parentTie, method: 'spoken', givenOn: '2026-12-01' },
  });
  const { id: account } = await createUser(await system.signInAsAdministrator(), 'yonas');
  await linkAccount(system, account, merged);
  const program = await createProgram(system, 'Sunday liturgy');
  await checkIn(hr, await openSession(hr, program, { time: '12:00' }), merged);
  const rows = [
    {
      ...{ ...HANA_ROW, guardianGivenName: 'Yonas', guardianFatherName: 'Tesfaye' },
      ...{ guardianGrandfatherName: 'Bekele', guardianPhone: '0911234567' },
    },
    { ...YONAS_ROW, birthDate: '23/04/1972' },
  ];
  const { id: batchId } = await check(officer, peopleFile(...rows));
  // Everyone called Yonas in this file is that person.
  const isMerged = ({ person }: { person: { id: string } | null }) =>
    !person || person.id === merged;
  for (const number of [2, 3]) {
    await decide(officer, batchId, number, (one) => (isMerged(one) ? 'same' : 'other'));
  }
  expect((await commit(officer, batchId, [2, 3])).commit).toMatchObject({ rows: 2 });

  const before = await columnsWith(merged);
  // Otherwise this would not show that they move.
  const moving = Object.keys(personIds).filter(
    (name) => personIds[name] === 'moves' && name !== 'people.not_duplicate.other_id',
  );
  expect(moving.filter((name) => !before.includes(name))).toEqual([]);

  await join(officer, { kept, merged });

  const after = await columnsWith(merged);
  expect(after.filter((name) => personIds[name] !== 'stays')).toEqual([
    // That the two themselves were once found to be different people.
    'people.not_duplicate.person_id',
    'people.person_record.id',
  ]);
});

/** Every column in the whole database that holds this id, on its own or within something else. */
async function columnsWith(id: string): Promise<string[]> {
  const tables = (await queryAsOwner(
    system.database,
    `SELECT schemaname, tablename FROM pg_tables
     WHERE schemaname NOT IN ('pg_catalog', 'information_schema')`,
  )) as { schemaname: string; tablename: string }[];
  const names = new Set<string>();
  for (const { schemaname, tablename } of tables) {
    const found = (await queryAsOwner(
      system.database,
      `SELECT DISTINCT key FROM "${schemaname}"."${tablename}" t, jsonb_each_text(to_jsonb(t))
       WHERE value LIKE '%${id}%'`,
    )) as { key: string }[];
    for (const { key } of found) {
      // The smaller id of a pair is in the first column, so which one it is in is up to chance.
      const column = tablename === 'not_duplicate' ? 'person_id' : key;
      names.add(`${schemaname}.${tablename}.${column}`);
    }
  }
  return [...names].sort();
}
