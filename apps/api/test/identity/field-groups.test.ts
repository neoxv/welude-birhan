import { Controller, Get, Module } from '@nestjs/common';
import { inFieldGroup } from '@wbssms/shared/access';
import { afterAll, beforeAll, describe, expect, test, vi } from 'vitest';
import { z } from 'zod';
import { AnyUser } from '../../src/platform/access.ts';
import { Returns } from '../../src/platform/contract.ts';
import { auditEntries } from '../support/audit.ts';
import { ExampleModule, HANA, MARTA, YONAS } from '../support/example-module.ts';
import { startTestSystem, type TestSystem } from '../support/system.ts';
import { signInWith, YOUTH } from '../support/users.ts';

let system: TestSystem;
beforeAll(async () => {
  system = await startTestSystem({ modules: [ExampleModule] });
});
afterAll(() => system.stop());

const basic = { id: YONAS.id, name: 'Yonas', family: [{ name: 'Sara' }] };
const personal = {
  ...basic,
  phone: '+251900000000',
  family: [{ name: 'Sara', phone: '+251900000001' }],
};
const everything = { ...personal, spiritual: { confessor: 'Abba Example' } };

test.each([
  { role: 'system_administrator' as const, sees: basic },
  { role: 'records_officer' as const, sees: personal },
  { role: 'hr_officer' as const, sees: everything },
  { role: 'hr_head' as const, sees: everything },
  { role: 'section_head' as const, sectionId: YOUTH, sees: personal },
])('$role gets only the field groups of the access table', async ({ sees, ...grant }) => {
  const browser = await signInWith(system, grant);

  const { status, body } = await browser.get(`/api/example-people/${YONAS.id}`);

  expect(status).toBe(200);
  expect(body).toEqual(sees);
});

test('a Section Head lists and opens only people of that Section', async () => {
  const browser = await signInWith(system, { role: 'section_head', sectionId: YOUTH });

  expect((await browser.get('/api/example-people')).body.items).toEqual([personal]);
  for (const person of [HANA, MARTA]) {
    const { status, body } = await browser.get(`/api/example-people/${person.id}`);
    expect(status).toBe(403);
    expect(body.code).toBe('app.no_access');
  }
});

test('a field group opened in one Section stays closed in the others', async () => {
  const browser = await signInWith(
    system,
    { role: 'system_administrator' },
    { role: 'section_head', sectionId: YOUTH },
  );

  const { items } = (await browser.get('/api/example-people')).body;

  const phones = items.map(({ name, phone }: typeof HANA) => [name, phone]);
  expect(phones).toEqual([
    ['Hana', undefined],
    ['Yonas', '+251900000000'],
    ['Marta', undefined],
  ]);
});

test('a refusal from inside a module names the person in the audit trail', async () => {
  const browser = await signInWith(system, { role: 'section_head', sectionId: YOUTH });
  const { user } = (await browser.get('/api/session')).body;

  await browser.get(`/api/example-people/${HANA.id}?phone=0900000000`);

  const entry = (await auditEntries(system, 'identity.access_refused')).at(-1);
  expect(entry).toMatchObject({
    actor_id: user.id,
    actor_username: user.username,
    person_id: HANA.id,
    details: {
      method: 'GET',
      path: `/api/example-people/${HANA.id}`,
      needed: ['basic_details.view'],
    },
  });
});

test('a view of sensitive details is logged although the request only reads', async () => {
  const head = await signInWith(system, { role: 'hr_head' });
  const { user } = (await head.get('/api/session')).body;
  const officer = await signInWith(system, { role: 'records_officer' });

  await head.get(`/api/example-people/${YONAS.id}`);
  await officer.get(`/api/example-people/${YONAS.id}`);

  const entry = (await auditEntries(system, 'example.spiritual_details_viewed')).at(-1);
  expect(entry).toMatchObject({
    actor_id: user.id,
    record_type: 'example.person',
    record_id: YONAS.id,
    person_id: YONAS.id,
  });
});

test('mistakes of a module fail instead of opening or losing something', async () => {
  const officer = await signInWith(system, { role: 'hr_officer' });
  // Nest logs the errors that this test causes on purpose.
  const errors = vi.spyOn(process.stderr, 'write').mockReturnValue(true);

  const withoutSection = await officer.get('/api/example-people/mistakes/no-section');
  const withoutTransaction = await officer.post('/api/example-people/mistakes/no-transaction');
  const withoutAccess = await officer.get('/api/example-people/mistakes/no-access-stated');
  errors.mockRestore();

  expect(withoutSection.status).toBe(500);
  expect(withoutTransaction.status).toBe(500);
  expect(withoutAccess.status).toBe(500);
  expect(await auditEntries(system, 'example.person_changed')).toEqual([]);
});

describe('whatever the contract is made of', () => {
  const Phone = z.string();
  const Contact = z.object({ name: z.string(), phone: inFieldGroup('personal_details', Phone) });
  const hana = { name: 'Hana', phone: '+251900000000', sectionId: null };
  const seen = { name: 'Hana' };

  /** A system with one route, which any user may call and which answers `{ answer }`. */
  async function answering(schema: z.ZodType, answer: unknown) {
    @Controller('answer')
    class AnswerController {
      @AnyUser()
      @Get()
      @Returns(z.object({ answer: schema }))
      show() {
        return { answer };
      }
    }
    @Module({ controllers: [AnswerController] })
    class AnswerModule {}
    return startTestSystem({ modules: [AnswerModule] });
  }

  interface Tree {
    name: string;
    phone?: string | undefined;
    children: Tree[];
  }
  const Tree: z.ZodType<Tree> = z.lazy(() => Contact.extend({ children: z.array(Tree) }));

  test.each<[string, z.ZodType, unknown, unknown]>([
    ['optional and nullable', Contact.nullable().optional(), hana, seen],
    ['read-only', Contact.readonly(), hana, seen],
    ['a default', Contact.default({ name: '' }), hana, seen],
    ['a default for input', Contact.prefault({ name: '' }), hana, seen],
    ['a value for errors', Contact.catch({ name: '' }), hana, seen],
    ['a tuple', z.tuple([Contact], Contact), [hana, hana], [seen, seen]],
    ['a record', z.record(z.string(), Contact), { a: hana }, { a: seen }],
    ['an intersection', Contact.and(z.object({ name: z.string() })), hana, seen],
    [
      'a union',
      z.discriminatedUnion('name', [Contact.extend({ name: z.literal('Hana') })]),
      hana,
      seen,
    ],
    ['partial', Contact.partial(), hana, seen],
    ['a described field', z.object({ phone: Contact.shape.phone.describe('Mobile') }), hana, {}],
    ['a read-only field', z.object({ phone: Contact.shape.phone.readonly() }), hana, {}],
    [
      'one that contains itself',
      Tree,
      { ...hana, children: [{ ...hana, children: [] }] },
      { ...seen, children: [{ ...seen, children: [] }] },
    ],
    ['any JSON', z.json(), { a: [1, null, 'b'] }, { a: [1, null, 'b'] }],
    // Marking a field of one contract says nothing about others that use the same schema.
    [
      'a schema that is marked elsewhere',
      z.object({ phone: Phone }),
      { phone: '1' },
      { phone: '1' },
    ],
  ])('restricted fields are left out: %s', async (_, schema, answer, expected) => {
    const answers = await answering(schema, answer);
    const user = await signInWith(answers);

    const { status, body } = await user.get('/api/answer');
    await answers.stop();

    expect(status).toBe(200);
    expect(body).toEqual({ answer: expected });
  });

  test.each<[string, z.ZodType]>([
    ['transform', Contact.transform((contact) => contact)],
    ['pipe', Contact.pipe(Contact)],
    ['nonoptional', Contact.required()],
    ['set', z.set(Contact)],
    ['map', z.map(z.string(), Contact)],
    ['unknown', z.unknown()],
    ['any', z.array(z.any())],
    ['custom', z.custom()],
    ['loose', z.looseObject({ name: z.string() })],
    ['catchall', z.object({}).catchall(Contact)],
    ['mark', z.array(inFieldGroup('personal_details', z.string()))],
  ])('the API does not start when it cannot see restricted fields: %s', async (_, schema) => {
    await expect(answering(schema, null)).rejects.toThrow('AnswerController.show');
  });
});
