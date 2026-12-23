import { Role } from '@wbssms/shared/identity';
import { expect } from 'vitest';
import { auditEntries } from '../support/audit.ts';
import { test } from '../support/test.ts';
import { signInWith, YOUTH } from '../support/users.ts';

test('everyone starts with English and the Ethiopian calendar', async ({ system }) => {
  const almaz = await system.signInAsAdministrator();

  const { body } = await almaz.get('/api/session');

  expect(body.user.preferences).toEqual({ language: 'en', calendar: 'ethiopian' });
});

test('the choices belong to the account, so they hold on every device', async ({ system }) => {
  const computer = await system.signInAsAdministrator();
  const phone = await system.signInAsAdministrator();

  const saved = await computer.patch('/api/preferences', {
    language: 'am',
    calendar: 'gregorian',
  });

  const chosen = { language: 'am', calendar: 'gregorian' };
  expect(saved).toMatchObject({ status: 200, body: chosen });
  expect((await phone.get('/api/session')).body.user.preferences).toEqual(chosen);
  const later = await system.signInAsAdministrator();
  expect((await later.get('/api/session')).body.user.preferences).toEqual(chosen);
});

test('language and calendar are chosen separately', async ({ system }) => {
  const almaz = await system.signInAsAdministrator();

  const language = await almaz.patch('/api/preferences', { language: 'am' });
  expect(language.body).toEqual({ language: 'am', calendar: 'ethiopian' });

  const calendar = await almaz.patch('/api/preferences', { calendar: 'gregorian' });
  expect(calendar.body).toEqual({ language: 'am', calendar: 'gregorian' });
});

test.for([...Role.options, 'nobody yet'] as const)(
  'any user can choose for themselves: %s',
  async (role, { system }) => {
    const sectionId = role === 'section_head' ? { sectionId: YOUTH } : {};
    const browser = await signInWith(
      system,
      ...(role === 'nobody yet' ? [] : [{ role, ...sectionId }]),
    );

    const { status } = await browser.patch('/api/preferences', { language: 'am' });

    expect(status).toBe(200);
    const { user } = (await browser.get('/api/session')).body;
    expect(user.preferences.language).toBe('am');
    const almaz = await system.signInAsAdministrator();
    expect((await almaz.get('/api/session')).body.user.preferences.language).toBe('en');
  },
);

test('a change of preferences is logged with its old and new value', async ({ system }) => {
  const almaz = await system.signInAsAdministrator();
  const { id } = (await almaz.get('/api/session')).body.user;

  await almaz.patch('/api/preferences', { language: 'am', calendar: 'ethiopian' });
  await almaz.patch('/api/preferences', { language: 'am' });

  expect(await auditEntries(system, 'preferences.changed')).toMatchObject([
    {
      actor_id: id,
      record_type: 'identity.account',
      record_id: id,
      changes: { language: { old: 'en', new: 'am' } },
    },
  ]);
});

test('an unknown choice is refused and changes nothing', async ({ system }) => {
  const almaz = await system.signInAsAdministrator();

  for (const choice of [{ language: 'fr' }, { language: 'am', calendar: 'julian' }, {}]) {
    const { status, body } = await almaz.patch('/api/preferences', choice);
    expect(status).toBe(400);
    expect(body.code).toBe('app.invalid_request');
  }

  const { body } = await almaz.get('/api/session');
  expect(body.user.preferences).toEqual({ language: 'en', calendar: 'ethiopian' });
});

test('someone who has not signed in has no preferences to change', async ({ system }) => {
  const { status, body } = await system.client().patch('/api/preferences', { language: 'am' });

  expect(status).toBe(401);
  expect(body.code).toBe('identity.not_signed_in');
});

test("the session tells the date in Addis Ababa, where a day starts before UTC's", async ({
  system,
}) => {
  system.clock.set('2026-12-20T20:59:59Z');
  const almaz = await system.signInAsAdministrator();
  expect((await almaz.get('/api/session')).body.today).toBe('2026-12-20');

  system.clock.set('2026-12-20T21:00:00Z');
  expect((await almaz.get('/api/session')).body.today).toBe('2026-12-21');
});
