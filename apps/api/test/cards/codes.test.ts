import { afterEach, beforeEach, expect, test } from 'vitest';
import { auditEntries, whileChangesWait } from '../support/audit.ts';
import { cancel, cardOf, codesOf, ExampleScannerModule, print, scan } from '../support/cards.ts';
import type { TestClient } from '../support/client.ts';
import { registerWithGuardian } from '../support/family.ts';
import { CHILD_FORM, fileForm, FIRST_SEMESTER, registerMember } from '../support/membership.ts';
import { bornOn, HANA, register, YONAS } from '../support/people.ts';
import { queryAsOwner } from '../support/postgres.ts';
import { startTestSystem, type TestSystem } from '../support/system.ts';
import { CHILDREN, signInWith } from '../support/users.ts';

/** Who has a card code, and which codes work when they are scanned. */

let system: TestSystem;
let officer: TestClient;
beforeEach(async () => {
  system = await startTestSystem({ modules: [ExampleScannerModule] });
  officer = await signInWith(system, { role: 'records_officer' });
});
afterEach(() => system.stop());

test('a Learner has a code from the start, and keeps it as a Member', async () => {
  const yonas = await register(officer, YONAS);
  const [code] = await codesOf(officer, yonas);

  expect(await scan(officer, code!)).toEqual({ personId: yonas, isCancelled: false });
  await fileForm(officer, yonas, FIRST_SEMESTER);

  expect(await scan(officer, code!)).toEqual({ personId: yonas, isCancelled: false });
  expect(await codesOf(officer, yonas)).toEqual([code]);
});

test('a Learner, and a newcomer who files a Form at once, get one code each', async () => {
  const yonas = await register(officer, YONAS);
  const { id: hana } = await registerMember(officer, HANA, CHILD_FORM);

  for (const id of [yonas, hana]) {
    expect(await cardOf(officer, id)).toEqual({
      canPrint: true,
      code: { id: expect.any(String), issuedAt: '2026-12-20T09:00:00.000Z', cancelledAt: null },
      otherCards: 0,
    });
  }
  const issued = await auditEntries(system, 'cards.code_issued');
  expect(issued.map(({ person_id }) => person_id).sort()).toEqual([yonas, hana].sort());
});

test('someone on record only for a child has no card', async () => {
  const { guardian } = await registerWithGuardian(officer, HANA);

  expect(await cardOf(officer, guardian)).toEqual({ canPrint: false, code: null, otherCards: 0 });
  const { status, body } = await print(officer, [guardian]);
  expect([status, body.code]).toEqual([409, 'cards.no_card']);
  expect(await cardOf(officer, guardian)).toEqual({ canPrint: false, code: null, otherCards: 0 });
});

test('a guardian who is registered later has a working code from then on', async () => {
  const names = { givenName: 'Sara', fatherName: 'Girma', grandfatherName: 'Wolde' };
  const details = { ...bornOn(YONAS, '1985-01-01'), ...names, contact: { phones: [] } };
  const { guardian } = await registerWithGuardian(officer, HANA);

  await register(officer, { ...details, onRecordAs: guardian });

  const { canPrint, code } = await cardOf(officer, guardian);
  expect([canPrint, code.cancelledAt]).toEqual([true, null]);
  const [text] = await codesOf(officer, guardian);
  expect(await scan(officer, text!)).toEqual({ personId: guardian, isCancelled: false });
  // Printing gave no other one.
  expect((await cardOf(officer, guardian)).code.id).toBe(code.id);
});

test('whoever was registered before there were cards gets a code with a Form or a card', async () => {
  const learner = await register(officer, YONAS);
  const member = await register(officer, YONAS);
  await queryAsOwner(system.database, 'DELETE FROM cards.code');
  expect((await cardOf(officer, learner)).code).toBeNull();

  await fileForm(officer, member, FIRST_SEMESTER);
  expect((await cardOf(officer, member)).code.cancelledAt).toBeNull();

  const [code] = await codesOf(officer, learner);
  expect(await scan(officer, code!)).toEqual({ personId: learner, isCancelled: false });
});

test('a registration that fails leaves no code behind', async () => {
  const tooYoung = { ...bornOn(HANA, '2025-01-01'), form: CHILD_FORM };

  expect((await officer.post('/api/members', tooYoung)).status).toBe(400);

  expect(await queryAsOwner(system.database, 'SELECT * FROM cards.code')).toEqual([]);
});

test('a cancelled code stops at once, and the next card has a new one', async () => {
  const yonas = await register(officer, YONAS);
  const [lost] = await codesOf(officer, yonas);
  const { code } = await cardOf(officer, yonas);
  system.clock.advance({ days: 1 });

  const { status } = await cancel(officer, yonas, code.id);

  expect(status).toBe(204);
  expect(await scan(officer, lost!)).toEqual({ personId: yonas, isCancelled: true });
  expect((await cardOf(officer, yonas)).code).toEqual({
    ...code,
    cancelledAt: '2026-12-21T09:00:00.000Z',
  });
  const [next] = await codesOf(officer, yonas);
  expect(next).not.toBe(lost);
  expect(await scan(officer, next!)).toEqual({ personId: yonas, isCancelled: false });
  expect(await scan(officer, lost!)).toEqual({ personId: yonas, isCancelled: true });
});

test('only the code that works for the person now can be cancelled', async () => {
  const yonas = await register(officer, YONAS);
  const hana = await register(officer, HANA);
  const { code } = await cardOf(officer, yonas);
  await cancel(officer, yonas, code.id);
  await print(officer, [yonas]);
  const present = (await cardOf(officer, yonas)).code;

  for (const [person, codeId] of [
    [yonas, code.id],
    [yonas, crypto.randomUUID()],
    [hana, present.id],
  ]) {
    const { status, body } = await cancel(officer, person, codeId);
    expect([status, body.code]).toEqual([409, 'cards.code_changed']);
  }
  expect((await cardOf(officer, yonas)).code).toEqual(present);
});

test('two officers who reissue lost cards at once cancel once and print the same new codes', async () => {
  const people = [await register(officer, YONAS), await register(officer, HANA)];
  const lost = await codesOf(officer, ...people);
  const other = await signInWith(system, { role: 'hr_officer' });
  for (const id of people) {
    const { code } = await cardOf(officer, id);
    const answers = await whileChangesWait(system, 2, () =>
      [officer, other].map((browser) => cancel(browser, id, code.id)),
    );
    expect(answers.map(({ status }) => status).sort()).toEqual([204, 409]);
  }

  const [one, two] = await whileChangesWait(system, 2, () => [
    codesOf(officer, ...people),
    codesOf(other, ...people.toReversed()),
  ]);

  expect(two).toEqual(one!.toReversed());
  expect(new Set([...lost, ...one!]).size).toBe(4);
  for (const [index, personId] of people.entries()) {
    expect(await scan(officer, one![index]!)).toEqual({ personId, isCancelled: false });
    expect(await scan(officer, lost[index]!)).toEqual({ personId, isCancelled: true });
  }
});

test('no card is printed with a code that is being cancelled', async () => {
  const yonas = await register(officer, YONAS);
  const { code } = await cardOf(officer, yonas);

  const [cancelled, sheet] = await whileChangesWait(system, 2, (waiting) => [
    cancel(officer, yonas, code.id),
    waiting(1).then(() => print(officer, [yonas])),
  ]);

  expect(cancelled!.status).toBe(204);
  expect([sheet!.status, sheet!.body.code]).toEqual([409, 'cards.code_changed']);
  expect(await auditEntries(system, 'cards.printed')).toEqual([]);
  // Printing again gives the new code.
  const [next] = await codesOf(officer, yonas);
  expect(await scan(officer, next!)).toEqual({ personId: yonas, isCancelled: false });
});

test('the database keeps one working code for each person, and never revives a cancelled one', async () => {
  const yonas = await register(officer, YONAS);
  const { code } = await cardOf(officer, yonas);
  const second = `INSERT INTO cards.code (id, person_id, token_hash, encrypted_token, issued_at)
    VALUES (gen_random_uuid(), '${yonas}', '\\x00', 'x', now())`;
  await expect(queryAsOwner(system.database, second)).rejects.toThrow('code_one_active');

  await cancel(officer, yonas, code.id);

  const revive = `UPDATE cards.code SET cancelled_at = NULL WHERE id = '${code.id}'`;
  await expect(queryAsOwner(system.database, revive)).rejects.toThrow(
    'code_printable_until_cancelled',
  );
});

test('what the QR code holds is random, and is stored only as a hash and encrypted', async () => {
  const hana = await register(officer, HANA);
  const { id: yonas } = await registerMember(officer, YONAS, FIRST_SEMESTER);

  const codes = await codesOf(officer, hana, yonas);

  expect(new Set(codes).size).toBe(2);
  // 26 characters out of 32 are 130 random bits, and leave no room for anything else.
  for (const code of codes) expect(code).toMatch(/^[A-Z2-7]{26}$/);
  const { code } = await cardOf(officer, hana);
  await cancel(officer, hana, code.id);
  const everything = JSON.stringify([
    await queryAsOwner(
      system.database,
      `SELECT person_id, encode(token_hash, 'escape') AS hash, encode(token_hash, 'hex') AS hex, encrypted_token FROM cards.code`,
    ),
    await auditEntries(system),
    await cardOf(officer, hana),
    (await officer.get(`/api/cards?sectionId=${CHILDREN}`)).body,
  ]);
  for (const secret of codes) expect(everything).not.toContain(secret);
  expect(await scan(officer, codes[0]!.toLowerCase())).toBeNull();
  expect(await scan(officer, 'https://example.org')).toBeNull();
  expect(await scan(officer, '')).toBeNull();
});
