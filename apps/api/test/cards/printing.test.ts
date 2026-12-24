import { readFileSync } from 'node:fs';
import { MAX_CARDS_IN_FILE } from '@wbssms/shared/cards';
import { expect } from 'vitest';
import { auditEntries } from '../support/audit.ts';
import { cancel, cardOf, print, printed } from '../support/cards.ts';
import { record, signInAsHrHead, termination } from '../support/decisions.ts';
import { readCards } from '../support/read-cards.ts';
import { CHILD_FORM, fileForm, FIRST_SEMESTER, registerMember } from '../support/membership.ts';
import { bornOn, HANA, moveToSection, register, YONAS } from '../support/people.ts';
import { JUNIORS } from '../support/settings.ts';
import { test } from '../support/test.ts';
import { CHILDREN, signInWith } from '../support/users.ts';

/** The PDF file with the cards, read the way that a printer and a scanner do. */

const amharic = (area: string) =>
  JSON.parse(
    readFileSync(
      new URL(`../../../../packages/shared/locales/am/${area}.json`, import.meta.url),
      'utf8',
    ),
  );

test('a card shows the name, the Section, and the Member Number or the word Learner', async ({
  system,
}) => {
  const officer = await signInWith(system, { role: 'records_officer' });
  const yonas = await register(officer, YONAS);

  const [learner] = await printed(officer, yonas);
  expect(learner!.text).toContain('Welude Birhan');
  expect(learner!.text).toContain('Yonas Tesfaye Bekele');
  expect(learner!.text).toContain('Youth');
  expect(learner!.text).toContain('Learner');
  expect(learner!.text).not.toContain('Member Number');

  const memberNumber = await fileForm(officer, yonas, FIRST_SEMESTER);
  const [member] = await printed(officer, yonas);
  expect(member!.text).toContain(`Member Number ${memberNumber}`);
  expect(member!.text).toContain('Youth');
  expect(member!.text).not.toContain('Learner');
});

test('it shows the Section of today, and none for someone too young for one', async ({
  system,
}) => {
  const officer = await signInWith(system, { role: 'records_officer' });
  const hana = await register(officer, HANA);
  const baby = await register(officer, bornOn(HANA, '2025-01-01'));
  await moveToSection(system, hana, JUNIORS, '2026-12-27');

  expect((await printed(officer, hana))[0]!.text).toContain('Children');
  system.clock.set('2026-12-27T09:00:00Z');
  expect((await printed(officer, hana))[0]!.text).toContain('Juniors');
  expect((await printed(officer, baby))[0]!.text).toMatch(/Hana Dawit Alemu Learner/);
});

test('eleven cards take two A4 pages, in the order asked for, each with its own code', async ({
  system,
}) => {
  const officer = await signInWith(system, { role: 'records_officer' });
  const names = [...'ABCDEFGHIJK'].map((letter) => `${letter}bel`);
  const ids: string[] = [];
  for (const givenName of names) ids.push(await register(officer, { ...YONAS, givenName }));

  const { status, headers, body } = await print(officer, ids);

  expect(status).toBe(200);
  expect(headers.get('content-type')).toBe('application/pdf');
  expect(headers.get('content-disposition')).toBe('attachment; filename="member-cards.pdf"');
  expect(headers.get('cache-control')).toBe('no-store');
  const pages = await readCards(body);
  expect(pages.map(({ codes }) => codes.length)).toEqual([10, 1]);
  for (const { width, height } of pages) {
    expect([Math.round(width), Math.round(height)]).toEqual([210, 297]);
  }
  expect(pages.flatMap(({ text }) => text.match(/[A-K]bel/g))).toEqual(names);
  expect(new Set(pages.flatMap(({ codes }) => codes.map(({ text }) => text))).size).toBe(11);
});

test('the QR codes can be read at their size on the card, also from a poor picture', async ({
  system,
}) => {
  const officer = await signInWith(system, { role: 'records_officer' });
  const ids = [];
  for (let count = 0; count < 10; count += 1) ids.push(await register(officer, YONAS));
  const { body } = await print(officer, ids);

  const [sharp] = await readCards(body, 300);
  // A phone that sees each card about 240 dots wide.
  const [poor] = await readCards(body, 72);

  expect(sharp!.codes).toHaveLength(10);
  expect(poor!.codes.map(({ text }) => text)).toEqual(sharp!.codes.map(({ text }) => text));
  sharp!.codes.forEach(({ width, left, top }, index) => {
    expect(width).toBeGreaterThan(27.5);
    expect(width).toBeLessThan(28.5);
    // Cards of 85.6 x 54 mm in two columns, 19.4 mm and 13.5 mm from the edges of the page.
    const card = { left: 19.4 + (index % 2) * 85.6, top: 13.5 + Math.floor(index / 2) * 54 };
    expect(left - card.left).toBeGreaterThan(40);
    expect(card.left + 85.6 - (left + width)).toBeGreaterThan(4.5);
    expect(card.top + 54 - (top + width)).toBeGreaterThan(4.5);
  });
});

test('reprinting keeps the code, also after the name on the card has become too long', async ({
  system,
}) => {
  const officer = await signInWith(system, { role: 'records_officer' });
  const long = await register(officer, {
    ...YONAS,
    givenName: 'W'.repeat(60),
    fatherName: 'M'.repeat(60),
    grandfatherName: 'Christodoulos Wolde-Tensae Gebre-Egziabher',
  });

  const [first] = await printed(officer, long);
  const [second] = await printed(officer, long);

  expect(first!.codes).toHaveLength(1);
  expect(second!.codes).toEqual(first!.codes);
});

test('the cards of a user who works in Amharic have Amharic headings', async ({ system }) => {
  const officer = await signInWith(system, { role: 'records_officer' });
  const yonas = await register(officer, YONAS);
  const { id: hana, memberNumber } = await registerMember(officer, HANA, CHILD_FORM);
  expect((await officer.patch('/api/preferences', { language: 'am' })).status).toBe(200);

  const [page] = await printed(officer, yonas, hana);

  for (const text of [
    amharic('app').school,
    amharic('people').learner,
    amharic('settings').sections.youth,
    amharic('settings').sections.children,
    amharic('membership').fields.memberNumber,
    'Yonas Tesfaye Bekele',
    memberNumber,
  ]) {
    expect(page!.text).toContain(text);
  }
});

test('a Member who has left gets no card, and is not offered one', async ({ system }) => {
  const officer = await signInWith(system, { role: 'records_officer' });
  const { id: hana } = await registerMember(officer, HANA, CHILD_FORM);
  const abel = await register(officer, { ...HANA, givenName: 'Abel' });
  const head = await signInAsHrHead(system);
  await record(head, hana, await termination(head, '2026-12-20'));

  const { status, body } = await print(officer, [abel, hana]);

  expect([status, body.code]).toEqual([409, 'cards.no_card']);
  expect(await auditEntries(system, 'cards.printed')).toEqual([]);
  expect((await cardOf(officer, hana)).canPrint).toBe(false);
  const { items } = (await officer.get(`/api/cards?sectionId=${CHILDREN}`)).body;
  expect(items).toEqual([
    {
      id: abel,
      givenName: 'Abel',
      fatherName: 'Dawit',
      grandfatherName: 'Alemu',
      sectionId: CHILDREN,
      memberNumber: null,
      code: (await cardOf(officer, abel)).code,
    },
  ]);
});

test('a request must name people who exist, each once, and not too many', async ({ system }) => {
  const officer = await signInWith(system, { role: 'records_officer' });
  const yonas = await register(officer, YONAS);
  const nobody = () => crypto.randomUUID();

  const answers = [];
  for (const ids of [
    [],
    [yonas, yonas],
    Array.from({ length: MAX_CARDS_IN_FILE + 1 }, nobody),
    Array.from({ length: MAX_CARDS_IN_FILE }, nobody),
    [yonas, nobody()],
  ]) {
    const { status, body } = await print(officer, ids);
    answers.push([status, body.code]);
  }

  expect(answers).toEqual([
    ...Array.from({ length: 3 }, () => [400, 'app.invalid_request']),
    ...Array.from({ length: 2 }, () => [404, 'people.person_not_found']),
  ]);
});

test('printing, cancelling and reissuing are in the audit log, for each person', async ({
  system,
}) => {
  const officer = await signInWith(system, { role: 'hr_officer' });
  const yonas = await register(officer, YONAS);
  const hana = await register(officer, HANA);
  const { code } = await cardOf(officer, yonas);

  await print(officer, [yonas, hana]);
  await cancel(officer, yonas, code.id);
  await print(officer, [yonas]);
  const next = (await cardOf(officer, yonas)).code;

  const entries = (await auditEntries(system)).filter(
    ({ action, person_id }) => action.startsWith('cards.') && person_id === yonas,
  );
  expect(entries.map(({ action, record_id }) => [action, record_id])).toEqual([
    ['cards.code_issued', code.id],
    ['cards.printed', code.id],
    ['cards.code_cancelled', code.id],
    ['cards.code_issued', next.id],
    ['cards.printed', next.id],
  ]);
  for (const entry of entries) {
    expect(entry).toMatchObject({ record_type: 'cards.code', changes: {}, details: {} });
    expect(entry.actor_username).toMatch(/^user-/);
  }
  const printedFor = (await auditEntries(system, 'cards.printed')).map((entry) => entry.person_id);
  expect(printedFor.sort()).toEqual([yonas, yonas, hana].sort());
});
