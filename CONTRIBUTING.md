# Working on WBSSMS

The language of the domain is in `GLOSSARY.md`, what to build in `docs/specs/version-1.md`, and past decisions in `docs/adr/`.

## Commands

Needs Node 24.12 or later, and Docker. Run `npm ci` once.

| Command                           | What it does                                                                                                                   |
| --------------------------------- | ------------------------------------------------------------------------------------------------------------------------------ |
| `docker compose up --detach`      | Starts the whole system at https://localhost. Settings: `.env.example`                                                         |
| `docker compose run --rm setup`   | Creates the first System Administrator. Refuses once one exists                                                                |
| `npm run dev`                     | A throwaway system with an administrator, for looking at screens. Restart it after changing the API. `PORT` sets the web port  |
| `npm run lint` / `npm run format` | ESLint and Prettier / rewrites files in the agreed format                                                                      |
| `npm run typecheck`               | TypeScript for every package                                                                                                   |
| `npm run check:boundaries`        | Which module uses what (see below)                                                                                             |
| `npm run test:web`                | Quick tests without a database: shared package, translations, repository checks                                                |
| `npm run test:api`                | API tests. One file: `npm run test:api -- sign-in`. A part: `-- --shard=1/2`                                                   |
| `npm run test:browser`            | Builds the web application and runs the browser tests. If a browser is missing: `npx playwright install --only-shell chromium` |
| `npm run check:compose`           | Starts the Compose system from nothing on free ports, checks it over HTTPS and removes it                                      |

All checks can run at the same time, in any number of worktrees: each test run starts its own PostgreSQL on a free port and removes it. `TEST_WORKERS` (4 by default) caps the workers of a run; browser tests use half as many. Two runs of `test:browser` in the _same_ worktree share `apps/web/dist`, so run those one after the other. Every push runs all of them (`.github/workflows/checks.yml`).

## Layout

```
apps/api/src/modules/<module>/   one folder per module of the spec
apps/api/src/platform/           clock, database, errors, contracts: usable by every module
apps/api/migrations/<module>/    SQL files
apps/api/test/<module>/          API tests; helpers in test/support
apps/web/src/features/<feature>/ pages, routes and menu items
apps/web/src/ui/                 components every feature uses
packages/shared/src/<area>.ts    request and response contracts, imported as @wbssms/shared/<area>
packages/shared/locales/         texts in English and Amharic
e2e/                             browser tests
```

Modules, features, translation files and migrations are **found by their folder**. There is no shared list to edit, so parallel branches rarely touch the same file. Keep it so: no `index.ts` in `ui/` or `packages/shared/`, and one contract file per area.

### API modules

`identity`, `settings` (organization and settings), `people`, `membership`, `cards`, `attendance`, `import`, `reports`, `audit`. The folder name is also the name of the module's database schema.

- `index.ts` is the module's public interface. It exports the Nest module as default, and the services others may call. Import another module's `index.ts`, never its other files.
- Tables live in `tables.ts`, which `index.ts` must not export. No module names another's schema: not in a query, and **not in a foreign key**. Store the UUID and check it through the owner's service.
- Two modules may not need each other. If they seem to, let the one that knows more call the other.
- `check:boundaries` enforces all of this. Its rules are in `.dependency-cruiser.js` and `scripts/check-table-ownership.ts`.

### Routes

Copy `identity/session.controller.ts`. In short:

- Every route needs a signed-in user unless marked `@Public()`. Get the user with `@CurrentUser() user: User`.
- Take input with `@Body({ schema })`, `@Query({ schema })` or `@Param({ schema })`. Describe the answer with `@Returns(schema)` or `@ReturnsNothing()`, and refusals with `@Refuses(...)`. This validates, publishes the OpenAPI description, and removes every field that the schema does not have. Answer with an object such as `{ items: [...] }`, not a bare array.
- Refuse with `new ApiError(status, 'area.reason', 'for developers')`. The user reads the text at `area:errors.reason`; a missing one fails `test:web`.
- Inject with an explicit token: `@Inject(Accounts) private readonly accounts: Accounts`. Without it Nest cannot tell what to inject, because no type metadata is emitted.

### Database

- Query through `database.connection`. Wrap a change and everything that belongs to it in `database.transaction(async () => ...)`; other modules called inside join the same transaction.
- Drizzle wraps database errors: the PostgreSQL code is in `error.cause.code` (`23505` duplicate, `23P01` overlap).
- Never use the database's `now()`; pass `clock.now()`.

## Adding a migration

```sh
npm run migration:new -- people add_phone    # apps/api/migrations/people/202612240915_add_phone.sql
```

Write plain SQL. The first migration of a module creates its schema.

- **Grant what the application needs** on every new table: it runs as `wbssms_app`, which has no rights by default. Normally `SELECT, INSERT, UPDATE`: nothing about a person is deleted.
- Any migration that has not run yet is applied, even one older than the last that ran. So branches can be merged in any order, provided that a migration builds only on what is already on the integration branch.
- Never change a migration after it is merged; the runner refuses. Add another.
- Describe new tables in the module's `tables.ts` as well. Constraints, indexes and grants belong only in the SQL.

## Tests

Write the test first, at one of the seams in the spec: the HTTP API, the browser, or the shared calendar service. Do not test services directly or replace the database.

### API test

```ts
import { expect } from 'vitest';
import { test } from '../support/test.ts';

test('a session starts at the time of signing in', async ({ system }) => {
  system.clock.set('2026-12-20T06:30:00Z');
  const almaz = await system.signInAsAdministrator();

  const { status, body } = await almaz.get('/api/session');

  expect(status).toBe(200);
  expect(body.signedInAt).toBe('2026-12-20T06:30:00.000Z');
});
```

Each test gets a `system` of its own: the real API, a clone of a migrated database, and the first System Administrator. That takes about a tenth of a second. For many small cases on the same data, such as the access table, start one with `startTestSystem()` in `beforeAll` and stop it in `afterAll`. Put helpers that prepare data in `test/support/`, one file per module, and let them work through the API. `queryAsOwner` is only for what must be true of the stored data itself, such as a hash or a refused deletion.

### The clock

`Clock` is the only source of the present time; ESLint refuses `new Date()` and `Date.now()` in the API. In tests it stands still at 2026-12-20 09:00 UTC until you call `system.clock.set('...')` or `system.clock.advance({ days: 1 })`.

### Browser test

Import `test`, `expect` and helpers from `e2e/support/test.ts`. Every test runs on a computer and a phone screen. A worker's tests share one system, so create what you need under names of your own. `system.setClock('...')` moves the clock. Call `expectAccessible(page)` on every new screen. A page error or a missing translation fails the test. Keep these to complete journeys: rules belong in API tests.

## Texts and translations

- Every text is in `packages/shared/locales/en/<area>.json` with the same key in `am/<area>.json`. One file per area; a new file is found by itself.
- Read it with `t('people:profile.title')`. Plurals: keys ending in `_one` and `_other`, and `t(key, { count })`.
- Amharic script may appear nowhere else, including tests and comments. Your Amharic is a draft for the fluent reviewer.
- `test:web` checks that both languages have the same keys and placeholders, and that every key and error code named in the code exists. ESLint refuses text typed into a component.

## Screens

- `features/<feature>/feature.tsx` exports the routes and menu items of a feature; see `features/home`. Menu groups and their order are in `app/feature.ts`.
- Wrap each page in `<Page title actions>`. Talk to the API with `request(schema, 'GET', '/path')` or `command(...)` from `api.ts` inside TanStack Query, and show errors with `<Failure error>`. When a session ends, the application goes to the sign-in page by itself.
- Look in `ui/` before making a component, and put a new one there when a second feature needs it. Each has a CSS module beside it.
- Take colours, spacing and type sizes from `styles/tokens.css`, never as literal values. Green carries the interface, gold only edges a green area, and red means an error and nothing else: mark warnings another way.
- Anything to tap is at least `var(--touch)` high. The one layout breakpoint is `48rem`.
