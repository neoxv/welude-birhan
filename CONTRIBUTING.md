# Working on WBSSMS

The language of the domain is in `GLOSSARY.md`, what to build in `docs/specs/version-1.md`, and past decisions in `docs/adr/`.

## Commands

Needs Node 24.12 or later, and Docker. Run `npm ci` once.

| Command                                              | What it does                                                                                                                                                                                                                                      |
| ---------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `docker compose up --detach`                         | Starts the whole system at https://localhost. Settings: `.env.example`                                                                                                                                                                            |
| `docker compose run --rm setup`                      | Creates the first System Administrator. Refuses once one exists                                                                                                                                                                                   |
| `docker compose run --rm fill <name>`                | Instead of `setup`: fills an empty system with 5,000 made-up people, 20 staff and 12 weeks of attendance. A number after the name makes fewer people                                                                                              |
| `docker compose run --rm restore-access`             | Gives a System Administrator a new password when none can sign in. They must set up two-step sign-in again                                                                                                                                        |
| `docker compose run --rm back-up` / `restore <file>` | Writes a backup to `backups/` / puts one back. `docs/running-the-system.md` is the guide for the school                                                                                                                                           |
| `npm run dev`                                        | A throwaway system with an administrator, for looking at screens. Restart it after changing the API. `PORT` sets the web port                                                                                                                     |
| `npm run lint` / `npm run format`                    | ESLint and Prettier / rewrites files in the agreed format                                                                                                                                                                                         |
| `npm run typecheck`                                  | TypeScript for every package                                                                                                                                                                                                                      |
| `npm run notices`                                    | Writes the licences of others that browsers must be given. `test:web` says when to run it                                                                                                                                                         |
| `npm run amharic-list`                               | Writes `docs/amharic-review.xlsx`, all texts for a fluent reader. `test:web` says when to run it                                                                                                                                                  |
| `npm run check:boundaries`                           | Which module uses what (see below)                                                                                                                                                                                                                |
| `npm run test:web`                                   | Quick tests without a database: shared package, translations, repository checks                                                                                                                                                                   |
| `npm run test:api`                                   | API tests, except those of speed. One file: `npm run test:api -- sign-in`. A part: `-- --shard=1/2`                                                                                                                                               |
| `npm run test:speed`                                 | API tests that judge how long something takes (`*.speed.ts`), one file at a time. `npm run test:api` and this together are all API tests                                                                                                          |
| `npm run test:browser`                               | Builds the web application and runs the browser tests on a computer, on a phone and in Firefox. One of them: `-- --project=firefox`. If a browser is missing: `npx playwright install --only-shell chromium` and `npx playwright install firefox` |
| `npm run check:compose`                              | Starts the Compose system from nothing on free ports, checks it over HTTPS and removes it                                                                                                                                                         |
| `npm run check:restore`                              | Fills such a system, backs it up, destroys it, restores it and compares every table. `FILL_PEOPLE=5000` for a full school                                                                                                                         |
| `npm run measure:speed`                              | Fills such a system with 5,000 people on two processors, and measures scans, searches and reports with 20 staff at once                                                                                                                           |

All checks except `test:speed` can run at the same time, in any number of worktrees: each test run starts its own PostgreSQL on a free port and removes it. `TEST_WORKERS` (4 by default) caps the workers of a run; browser tests use half as many. Two runs of `test:browser` in the _same_ worktree share `apps/web/dist`, so run those one after the other. Run `test:speed` while the computer has little else to do, because it measures that too. Every push runs all of them (`.github/workflows/checks.yml`), `test:speed` on a computer of its own. A test with a limit to the time that something takes belongs in a file `<name>.speed.ts`.

## Layout

```
apps/api/src/modules/<module>/   one folder per module of the spec
apps/api/src/platform/           clock, database, errors, contracts: usable by every module
apps/api/src/commands/           programs for whoever runs the system, such as `migrate` and `setup`
apps/api/migrations/<module>/    SQL files
apps/api/assets/                 fonts for PDF files
apps/api/test/<module>/          API tests; helpers in test/support
apps/web/src/features/<feature>/ pages, routes and menu items
apps/web/src/ui/                 components every feature uses
packages/shared/src/<area>.ts    request and response contracts, imported as @wbssms/shared/<area>
packages/shared/locales/         texts in English and Amharic
e2e/                             browser tests
```

Modules, features, translation files and migrations are **found by their folder**. There is no shared list to edit, so parallel branches rarely touch the same file. Keep it so: no `index.ts` in `ui/` or `packages/shared/`, and one contract file per area.

### API modules

`identity`, `settings` (organization and settings), `people`, `membership`, `cards`, `attendance`, `import`, `merging`, `reports`, `audit`. The folder name is also the name of the module's database schema.

- `index.ts` is the module's public interface. It exports the Nest module as default, and the services others may call. Import another module's `index.ts`, never its other files.
- Tables live in `tables.ts`, which `index.ts` must not export. No module names another's schema: not in a query, and **not in a foreign key**. Store the UUID and check it through the owner's service.
- Two modules may not need each other. If they seem to, let the one that knows more call the other.
- `check:boundaries` enforces all of this. Its rules are in `.dependency-cruiser.js` and `scripts/check-table-ownership.ts`.

### Routes

Copy `identity/session.controller.ts`. In short:

- Every route says who may use it; see [Access](#access). Get the user with `@CurrentUser() user: User`.
- Take input with `@Body({ schema })`, `@Query({ schema })` or `@Param({ schema })`. Describe the answer with `@Returns(schema)` or `@ReturnsNothing()`, and refusals with `@Refuses(...)`. This validates, publishes the OpenAPI description, and removes every field that the schema does not have. Answer with an object such as `{ items: [...] }`, not a bare array.
- For text that a request brings, use `TypedText` or `EnglishText` from `@wbssms/shared/text`, not `z.string()`. They refuse invisible characters, some of which the database cannot take. `IsoDate` refuses years that nobody can mean.
- Browsers keep no answer: every one says `Cache-Control: no-store`.
- A route whose answer takes long injects `CurrentRequest` from `platform/current-request.ts`: `left` is aborted once the user has gone, and `admitAgain()` tells what the user may do by now, or refuses. No import into your Nest module is needed.
- Refuse with `new ApiError(status, 'area.reason', 'for developers')`. The user reads the text at `area:errors.reason`; a missing one fails `test:web`.
- Inject with an explicit token: `@Inject(Accounts) private readonly accounts: Accounts`. Without it Nest cannot tell what to inject, because no type metadata is emitted.

### Database

- Query through `database.connection`. Wrap a change and everything that belongs to it in `database.transaction(async () => ...)`; other modules called inside join the same transaction.
- A `transaction` inside another is a part of it. If the part fails, only its own changes are undone, so the caller may catch the error and go on, for example with the next row of an import. Without a `transaction` of its own around it, a failed step that is caught leaves its earlier changes in place.
- Wait for everything inside a transaction before it ends, and run its parts one after the other. Work that outlives its transaction, or that goes on beside an unfinished part, throws. So do not use `Promise.all` where one of the calls may open a transaction.
- A failed query is logged without its values, because they can be personal data. Log errors as objects, `logger.error(error)`: `SafeLogger` cannot clean a text such as `error.message`.
- Drizzle wraps database errors: the PostgreSQL code is in `error.cause.code` (`23505` duplicate, `23P01` overlap). To turn one into a refusal, name the constraint in the migration and ask `violates(error, 'section_letter_unique')` from `platform/database/violation.ts`.
- Never use the database's `now()`; pass `clock.now()`. The day at the school is `clock.today()`: until 03:00 in Addis Ababa, the UTC date is still yesterday.

### Daily jobs

Prefer a rule that gives the right answer for any day, such as a Status stored together with the one that follows, or a list that is worked out when it is asked for. If something has to be written on a certain day, register it with `DailyJobs` from `platform/daily-jobs.ts`; no import into your Nest module is needed.

- `main.ts` starts the jobs together with the API, so in Compose too. They run at once, and then within ten minutes after each midnight in Addis Ababa. If one fails, all are run again every ten minutes until none does. The log says `Daily jobs done for 2026-12-24`. The commands and the test systems do not start them.
- A job finds out by itself what is left to do. It may run twice on a day, in two copies of the API at once, and for the first time after days when the server was off. So lock each record, look again whether it still needs the change, and date the change from the day on which it was due. Use a transaction for each record, so that one with a problem does not hold up the others.
- The audit log says that the system did it, because no user is behind it.

In API tests, `system.runDailyJobs()` does what the real system does once a day, and `system.startCopy()` gives a second copy of the API on the same database.

## Access

`packages/shared/src/access.ts` holds the spec's access table: which role has which permission, such as `personal_details.view`. The API and the web application both use it. A role can do nothing that is not listed there. If a ticket needs a permission that is missing, add it there and to `access-table.test.ts`.

A user's `Access` combines all grants that apply today. A grant may be limited to one Section, stored as a UUID; a Section Head's always is.

**1. State it on the route or controller**, from `platform/access.ts`. A route that states nothing fails.

| Decorator                     | Admits                                                                          |
| ----------------------------- | ------------------------------------------------------------------------------- |
| `@Allow('cards.manage')`      | Users with the permission for the whole school. With several, any one is enough |
| `@AllowInSection('people.…')` | Also users who have it only in some Sections. The handler must do step 2        |
| `@AnyUser()`                  | Everyone who is signed in, for things such as their own settings                |
| `@Public()`                   | Everyone                                                                        |

**2. Keep to the Sections**, with `@CurrentAccess() access: Access`:

```ts
const sections = access.sections('basic_details.view'); // 'all', or the UUIDs to filter a list by
requireAccess(access, 'basic_details.view', { sectionId: person.sectionId, personId: person.id }); // one record
access.may('sessions.run', { sectionId }); // true or false; without a Section: for the whole school
```

`sectionId: null` means that the person has no Section, which only whole-school access covers. To refuse for another reason that depends on who the user is, throw `new NoAccess([permission], personId)`. Every refusal answers 403 `app.no_access`, or `app.own_record` if the record is the user's own, and is logged by itself, with the pattern of the route and not the address that was typed. Someone limited to Sections gets the same refusal for a record elsewhere and for an id that belongs to nobody, so that the answer does not tell what exists: for a person, `people.requireFor` does that.

**3. Mark restricted fields in the contract:**

```ts
export const PersonProfile = z.object({
  id: z.uuid(),
  name: z.string(),
  phones: inFieldGroup('personal_details', z.array(z.string())),
  confessor: inFieldGroup('spiritual_details', z.string().nullable()),
});
```

The field becomes optional, and the API leaves it out for anyone without `<group>.view` in that person's Section. For this the handler must return `sectionId` in the same object as the field, also where the contract does not have it; otherwise the request fails. This works inside objects, arrays, tuples, records, unions, intersections and `z.lazy`, also when they are optional, nullable, read-only or have a default. With anything else in `@Returns` in which a restricted field could be missed, such as `.transform()`, `.pipe()`, `.required()`, `z.unknown()` or `z.looseObject()`, the API does not start, and the error names the route. Use `z.json()` for free-form data, which must hold nothing restricted. The filter protects answers made with `@Returns` only: a file, such as an export, must ask `access.may` itself.

**In the web application**, give the page in `feature.tsx` its `needs: ['users.manage']` if its API routes use `@Allow`, or `needsInSection: [...]` if they use `@AllowInSection`. Other users get the no-access page, and no menu item. Within a page, `useAccess()` answers the same questions as above. It only decides what to show.

## What a page may load

`docker/proxy.Caddyfile` sends the security headers, for the web application and the API alike.

- **Content-Security-Policy**: `default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'none'`. So everything comes from our own files: no script or style written into a page, no `eval` or `new Function`, no picture or font as a `data:` address, nothing from another site. A `style={{ ... }}` of React and a file that is saved with `saveFile` are allowed. Add an exception only for what a browser test shows to be needed, never `'unsafe-inline'` or `'unsafe-eval'` for scripts.
- **The browser tests run under the same policy.** `e2e/support/test.ts` reads it from the Caddyfile for its web server, and a test fails if a page does anything that the policy refuses, also when the page goes on working.
- **Zod** would try `new Function` when the first contract is made, which a browser reports although nothing comes of it. `no-eval.ts` turns that off, and `main.tsx` imports it first. A new library that builds code from text needs the same or cannot be used.
- **The description of the API** at `/api/docs` is a page of Swagger UI. It alone gets `style-src 'self' 'unsafe-inline'; img-src 'self' data:`, and no exception for scripts.
- **Strict-Transport-Security** (`max-age=31536000`, without `includeSubDomains` and `preload`) is sent only if the site address is a name for which Caddy gets a public certificate. Not for `localhost`, an IP address or a name that ends in `.localhost`, `.local`, `.internal` or `.home.arpa`: a browser would hold everything else at that address to HTTPS for a year.
- `npm run check:compose` checks the headers of the real proxy, and those three kinds of address.

## Accounts and sessions

`identity/account-protection.ts` has the rules, with the two limits from the settings.

- **A System Administrator without two-step sign-in** gets 403 `identity.two_step_needed` from every route but those marked `@AnyUser({ beforeTwoStep: true })`, which are only the ones on the way to setting it up. The web application shows that page by itself.
- **Someone who lost the phone** signs in with a recovery code. Without those either, a System Administrator turns two-step sign-in off on the user's page. If no System Administrator can sign in, whoever runs the server uses `commands/restore-access.ts <username>`, which sets a new password, unlocks the account and turns two-step sign-in off until it is set up again. All of it is in the audit log.
- **Failed attempts** are judged one after another, under a lock on the account (`lockAccount`). Take the same lock for anything that a sign-in must not overtake, and start a session only while holding it. A refused sign-in never says that an account is locked. Nobody can unlock their own account, or whoever finds a computer signed in could guess the password on and on.
- **Before something that would let a stranger at an unattended computer keep the account**, ask for the password and do it inside `accounts.withPassword`.
- **Idle sessions**: `api.ts` sends with each request how long ago the user last touched the page (`x-idle-seconds`). So a page may ask for news as often as it likes without keeping the session alive. A request that is not a GET counts as activity, so do not send one from a timer. A query that sends one, such as a search by name with POST, gets `...onlyWhenAsked` from `api.ts` among its options: without it the query is sent again whenever the window gets the focus or the connection is back, which would keep an unattended screen signed in. `test:web` refuses such a query without it (`apps/web/src/api.test.ts`), so send the request in the `queryFn` itself, where the test sees it. Do not call `fetch` yourself.

## Secrets in the database

`Encryption` in `platform/encryption.ts` encrypts what must stay secret even in a copy of the database. Inject it; no import into your Nest module is needed.

```ts
const place = `people.spiritual_details:${person.id}`;
const stored = this.encryption.encrypt(JSON.stringify(details), place); // for a text column
const details = JSON.parse(this.encryption.decrypt(stored, place));
```

- `place` ties a value to its field and record. Decrypting with another one fails, so a value cannot be moved to another record in the database. When records are joined, `SpiritualDetails.join` decrypts and encrypts again.
- The length of a value can be seen. If that tells something, fill the text up to a fixed length first, as `#seal` in `spiritual-details.ts` does.
- The same value looks different each time, so it cannot be searched or compared. To look something up, store a hash beside it, as for sessions and recovery codes. SHA-256 is enough only for long random values.
- The key is `ENCRYPTION_KEY`, 32 bytes in base64 (`openssl rand -base64 32`), and the API does not start without it. Compose has a public trial key as its default, and the API and the commands on accounts warn while that is used. With another key than before, codes from authenticator apps are refused with `identity.codes_unreadable` and the server log says why; recovery codes and `restore-access` still work. Whoever loses or changes it can never read the values again, so it must be kept apart from the backups of the database.

## Sections, lists and thresholds

The settings module owns them. Add `SettingsModule`, the default export of `modules/settings/index.ts`, to the `imports` of your Nest module, and inject what you need:

```ts
// Sections: the ages depend on the day. Ask once for many people.
const sections = await this.sections.on(day); // [{ id, code, name, letter, minAge, maxAge }]
const section = sectionForAge(sections, ageOn(birthDate, day)); // from @wbssms/shared/settings
await this.sections.require(sectionId); // the Section today, or 400 settings.section_not_found

// Lists: store the id of the item.
const reason = await this.lists.require('termination_reasons', id); // 400 settings.item_not_offered
await this.lists.require('occupations', id, person.occupationId); // may keep an item that is retired
const { occupations } = await this.lists.all(); // with the retired items, to name those in records

// Thresholds: read them when a rule needs one, because a change applies at once.
const { failedAttempts, idleMinutes, lateGraceMinutes, lockingDays } =
  await this.thresholds.current();
```

- `sectionForAge` answers undefined for a child too young for any Section. Everyone older fits exactly one.
- The letter is the present one, for a Member Number issued now. A Section's name, letter and ages can change; its id and `code` cannot.
- Do not test for names. A rule about an item uses its `code`: the reasons `death`, `withdrawal` and `transfer_out` are always there. If a rule needs another, set `fixed` for that item in a migration, so that nobody can retire it.
- A new list is a value of `ListName`, its items in a migration of the settings module, and texts at `settings:lists` and `settings:items.<list>`. A new threshold is a column and a field of `Thresholds`.

**In the web application**, every signed-in user may read `sectionsQuery` and `listsQuery` from `school.ts`. Offer only items that are not `retired`, and the one that the record already has. Show names through `useSettingNames()`: `name('sections', section)` or `name('items.occupations', item)`. They are stored in English. The Amharic comes from the translation files as long as the name is still the original one; a name that an administrator changed or added is shown as it was typed.

In API tests, `CHILDREN` and `YOUTH` in `support/users.ts` and `SECTIONS` in `support/settings.ts` are the ids of the Sections that every system starts with. In browser tests, the tests of a worker share the settings, so put back what you change.

## People

The people module owns everyone in the register: names, details, and the Section each person belongs to from one day to another. Add `PeopleModule`, the default export of `modules/people/index.ts`, to the `imports` of your Nest module, store the id of the person, and inject what you need:

```ts
const person = await this.people.require(id); // today, or 404 people.person_not_found
const people = await this.people.byIds(ids, day); // a Map by id, as they were on that day
const roster = await this.people.inSections(sectionIds, day); // ordered by name
const found = await this.people.withName('haile', { day, sections: 'all', limit: 20 });
const listed = await this.peopleFinder.all(search, access, { needs: 'reports.view', day });

await this.registration.registerLearner(newPerson, access); // { id }, joins your transaction
```

- Each answer is a `PersonOnDay`: the id, the three names, `birthDate`, `sectionId`, `isLearner`, `isFormerLearner`, and the `memberNumber`, `category` and `status` of a Member, which are null for others. Without a `day`, it is about today. Use the Section of the day in question, such as that of a Session, never today's for the past. Ask once for many people.
- None of these check who is asking. For one person whom a request names, call `people.requireFor(access, 'basic_details.view', id)` instead of `require`. Limit a list to `access.sections(...)`.
- `sectionId` is null for someone too young for any Section, who gets none until a Section is recorded. `birthDate` is null only for someone who is on record for another person, such as a guardian: the database asks for a gender and a birth date only of those who were registered (`learner_from`).
- **Basic details** are the names, the Section, whether someone is a Learner, and the Member Number, Category and Status. Everything else is in the group `personal_details`, including gender, birth date and age. The list of people has basic details only, and for who may see personal details whether the profile is incomplete. A route that shows personal details of a child (`isMinor`) logs `people.child_details_viewed`, as `people.controller.ts` does.
- The database refuses two Section periods of one person on the same day (`section_period_overlap`), and any deletion. A Section changes only by a decision, through `SectionMoves.move`; see [Decisions](#decisions). `reason` and `decision_reference` of a period are in the group `decision_details`.
- Someone is on record only for another person, such as a guardian, as long as `learner_from` is null. They have no Section, and nothing more is asked of them. The day stays when a Learner becomes a Member: someone is a Learner (`isLearner`) from it on for as long as they have no Member Number and have not left. `isLearnerOn` in `learners.ts` is the whole rule.
- `people.lock(id)` makes other changes to the same person wait until your transaction ends. Call it before reading what the change depends on.
- Put `PersonName` and `PhoneNumber` from `@wbssms/shared/people` in the contract of anything that takes a name or a phone. They put it into the one form in which it is stored, so stored phones can be compared directly. `fullName(person)` writes the name.

- **To register someone who is on record only for another person**, send `NewPerson` with their id in `onRecordAs`. They keep the id and everything that is recorded, and only what is missing is added, as a change in their history. Everything else is as for a newcomer: a Section, a card code, and the question about duplicates. It needs `people.register` for the whole school, because they belong to no Section. The page is `/members/new?as=<id>`.

### Searching and filtering

`PeopleFinder` answers every question of the kind "which people". The register uses `page`, and a report uses `all`, or `count` for numbers alone, with the same `PeopleSearch` from `@wbssms/shared/people-search`, so all find the same people. `registeredOnly` leaves out those who are on record only for somebody else, whom the register does list. `POST /api/people/search` is a POST because a name or a phone must not be in an address.

- **Access is part of the query.** A filter by a personal detail finds only people whose personal details the user may see, and is refused to anyone who may see nobody's. A phone finds only them too, and says nothing about others. So neither the people nor their number tell what the user may not see. `needs` limits `all` further, such as to the Sections in which the user may see reports.
- **To add a filter**, add it to `PeopleFilters`, to `conditionsOf` in `people-finder.ts` and to `useFilters` in `search-form.tsx`. If it is about a personal detail, name it in `personalFilters` as well, and in `personal()` in `test/people/searching.test.ts`, which tries it as each role.
- **Ages** are those of the profile: completed years, counted from the estimate if a birth date is approximate. Only the protection of [children](#children) goes by `isMinor`.
- **Names** are found by `NameSearch`. It reads each name on record once, decides in memory which of them each typed word finds (`name-finder.ts`), and gives the query those names. There are a few hundred names among thousands of people, so this takes some milliseconds. No key is stored and no index is needed, and whoever changes a name has nothing to call. Use it wherever people are searched by name. `soundAlike` is stricter: it decides whether two whole names are one.
- **On the page**, filters are in the query of the address, and the text behind the `#`, which a browser sends to no server. Signing in again drops that part, because it may be somebody else who signs in. Build such addresses with `addressOf` in `features/people/search/people-search.ts`, for example to link a number to the people it counts.

`npm run test:speed -- large-search` measures searches with 5,000 people. `SEARCH_USERS=20 SEARCH_ROUNDS=10` makes it the load that the spec asks for.

### Guardians and family

`family.ts` in the people module owns who is related to whom (`family_tie`) and what guardians agreed to (`consent`).

- A tie says what `relative_id` is to `person_id`. Two people have at most one tie at a time, whichever way round, so nobody can be the guardian of their own guardian. A change ends the tie and adds another.
- **Under 18** is `isMinor(birthDate, day)` from `@wbssms/shared/calendar`; see [Children](#children). A parent or guardian must be an adult, also on the day of a consent.
- `Family.requireEssentials(personId)` refuses to leave someone under 18 without a primary guardian, or anyone registered without a phone of their own or of that guardian. Call it at the end of any transaction that changes a birth date, a phone or a guardian: for the person, and for everyone whose primary guardian they are. `requireFitting` does both for a birth date or phone.
- **Learners who left or died** have a row in `people.departure` and are `isFormerLearner` on each day that it covers. A Membership hides it, because then the Status says who is here. `Departures` keeps the rules, and `LearnerDepartures` in the membership module decides who may record it and logs it in the words of all decisions, so that Auditors do not learn who left. Whoever asks for present people must leave out both Terminated Members and former Learners. They keep their Section, as Terminated Members do. After a merge, two departures can cover the same day: coming back ends both.
- **Someone recorded as dead** (a Member Terminated for the reason `death`, or a Learner with a departure `died`: `Standings.deaths` has both) does not become a primary guardian, and consent of theirs is refused for a later day. Whoever was the guardian already stays it on record, so that other corrections can still be saved (`requireEssentials`), but the child counts as having none: in `missing`, among the incomplete profiles and on the follow-up list "No guardian". `Standings.deathsOf` knows, and `Standings.deaths` for a query, because the membership module registers it there.
- **What someone sees of a relative through a person**: names and relationship, and the phones of parents and guardians, whatever Section the relative belongs to. These are family details of the person, so they need `personal_details.view` there. Everything else about the relative follows from the relative's own Section.
- Whoever shows the details of a guardian calls `recordGuardianView`, which logs `family.guardian_viewed` for each child concerned. The search for a relative (`POST /api/relatives/search`) does so for every phone in its answer. Of parents and guardians outside the user's Sections it tells only names and phones.

**An incomplete profile** is defined in `completeness.ts` and nowhere else. To ask for one more detail, add it to `MissingDetail` and to the table `wanted`, with a text at `family:missing`. `missingDetails(known, day)` lists what is missing from a record, which need not be stored yet, and `isIncomplete(day)` is the same rule as a condition for a query on `person`. A test compares the two. What is missing is a personal detail, so the filter by it is one of the `personalFilters`.

### Filtering by Category and Status

The people module cannot ask the membership module, which depends on it. Instead, `Standings` in the people module is a place where the membership module registers a query: the number, Category and Status of every Member on a day. `people.ts` joins it as `standing` wherever it reads people, so there is no copy to keep up to date. `PeopleFinder` filters by them. In another query, use the columns of `standing`, such as `eq(standing.status, 'active')` or `isNull(standing.memberNumber)`. They work for any day.

`npm run test:speed -- large-register` checks the speed with 5,000 people.

### Duplicates

Whoever records someone new is asked about everyone on record who may be the same person. Until then, saving is refused with 409 `duplicates.undecided`, whose `fields` say who is undecided: the person, or a new guardian or relative. `POST /api/duplicates/search` shows them beside the new person. The request is then sent again with the ids of those who are somebody else in `notDuplicateOf`, or with the relative who is on record, or not at all.

- **How names are compared** is in `sounds.ts`: `soundAlike(one, other)`. The usual spellings, and names that must stay apart, are in `test/people/spellings.ts`. Add to that list first. `soundKey(name)` is equal for all spellings of a name but shortened ones, such as `G/Mariam`, and a few different names share one, such as Girma and Girum. So use it to narrow down, and `soundAlike` to decide.
- **Which people match** is `reasonsFor` in `known-people.ts`, and nowhere else. A phone in common is never enough, because families share one.
- **Nothing about names is stored** apart from the names. The keys are made when people are compared, which takes some 30 ms with 5,000 on record. So the comparison follows every correction by itself: whoever changes a name, a birth date, a phone or a guardian has nothing to call. If a correction makes two people alike, they become an undecided pair. A pair that was decided about stays decided.
- **Whoever records people** does it in `Duplicates.recording(work)`, which is a transaction, and not in `database.transaction`. One runs at a time, and the others wait without a database connection, so that scans are still answered. In it, call `Duplicates.known()` before anything is saved, and `requireDecisions` once it is. `known` takes a lock until the transaction ends, against a second server or a transaction begun in another way. `registerLearner` and `Family.add` do all this already.
- **A newcomer and their own new guardian** are compared too. The answer is `isSomeoneElse` of the guardian, who has no id yet.

For many people at once, such as an import, load everyone once:

```ts
const known = await this.duplicates.known(); // outside a transaction it takes no lock
const matches = known.matchesOf(someone); // [{ id, reasons }], the most alike first
known.add(`row ${index}`, someone); // compares the next rows with this one too

await this.registration.registerLearner(newPerson, access, known); // adds them to `known`
```

If a row is undone after `registerLearner`, ask `known()` again, because it still has that person. `Duplicates.undecidedPairs()` gives every two people on record who may be the same and were not decided about. It and `known` do not check who is asking.

**An officer of some Sections** is asked only about people whom they may see. Of anyone else who is alike they are told nothing, in no answer, because that would tell who exists elsewhere. Their registration is saved, `duplicates.left_open` is logged, and the pair is among the undecided ones. A relative from elsewhere whom they may choose is shown and compared by name and phones only: `Reach` says so with `as_relative`. The requests do the same work whether or not someone hidden is alike, so that their time does not tell either.

In API tests, `register` and `registerMember` answer that nobody is the same, and `answered(officer, person)` gives the request with those answers, so a test may use the same names again.

### Joining two records of one person

A Records Officer compares any two records on `/members/duplicates` and joins them. One is kept. The other stays in the database as it was and leads to the kept one (`merged_into`). **It cannot be undone**, and nothing is deleted. `merges.ts` in the merging module decides who may do it and calls each module in turn, in one transaction. Each module moves its own part.

- **`people.person` is a view** of the records that count, so no query finds someone merged away. The table is `people.person_record`. A new column goes into the table, and then into the view with `CREATE OR REPLACE VIEW`.
- **An id that was stored or sent earlier** may be that of a record merged away. `GET /people/:id` answers with the kept one, and the profile page goes to its address. Check-ins and corrections go on with the kept one. Everything else answers 409 `people.merged`, after the check of access to the kept one. A record can be joined between that check and the next query: read people whom a request has just found with `people.stillThere(ids)`, and throw `people.whyGone(id)` if a row is missing. For ids in a log or in JSON, ask `people.presentIds(ids)`. `people.everyIdOf(id)` gives all the ids of one person.
- **Every column with the id of a Person** is declared in `person-ids.ts` of its module, with what a merge does: it `moves`, or it `stays` because it says what was so. `test/merging/person-ids.test.ts` fails for a new `uuid` column that is not declared, and looks for the old id in the whole database after a merge.

To add a module or a table to a merge:

1. Declare the column in the module's `person-ids.ts`. A new module exports `personIds` and is named in `merging/person-ids.ts`.
2. If it moves, export a service with `moveAll(from, to)`, such as `CardMerge`, and call it in `Merges.merge`, before `attendanceMerge.moveAll`. It checks no permission. It logs what somebody would look for in the log.
3. Give the person in `person-ids.test.ts` such a row. The test fails if there is none.

**The order of locks** is the same for everyone, or two requests could wait for each other for ever:

1. `Duplicates.recording`, for whatever records or joins people.
2. A lock that only a merge takes. Whatever writes about a person without locking them calls `people.holdOffMerges()` first of all, and only then asks who the person is. Check-ins, closing, corrections, printing cards and linking accounts do.
3. The people and their relatives, in the order of their ids (`people.lock`, `Family.lockWithRelatives`).
4. Whatever else belongs to them, and Sessions last.

So a transaction that locks rows of its own, such as those of an import, must begin with 1 before it locks them.

**What is kept** where both records say something:

| What                | Rule                                                                                                                                                                                                                                                                                               |
| ------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Details             | The officer chooses wherever the two differ. What only one of them says is kept. The other value goes into the history, marked `isOfOther`. A birth date that does not fit the Category needs `ageConfirmed`, as in a correction                                                                   |
| Spiritual details   | The kept record counts, and what it lacks is filled in from the other. The rest goes into the history that HR sees. The officer is never told that there are any                                                                                                                                   |
| Memberships         | The one that began first goes on with its number. The other number and paper ID still find the person and are never given out again                                                                                                                                                                |
| Category and Status | If the two agree on every day on which both had them, these hold. Otherwise an HR Head says which is right, because that is a change of a standing                                                                                                                                                 |
| Planned changes     | Those that were recorded last go on, or those of the Membership that the HR Head chose. Records Officers are not told of any. A planned Special Regular that no longer holds is called off, and so is a Status that can no longer follow, such as a readmission of someone who has not left        |
| Sections            | A decision beats a registration, and a later decision an earlier one. Otherwise the officer chooses                                                                                                                                                                                                |
| Family              | Two ties to the same relative become one: the primary guardian, then a parent or guardian, then any other. Of two primary guardians the officer chooses one, and the other stays a relative. Two people who are each other's family cannot be joined. `Family.requireFitting` holds for the result |
| Cards               | All go on working, and cancelling stops all                                                                                                                                                                                                                                                        |
| User accounts       | Links move, past ones too, so nobody can decide about themselves afterwards. Whoever is or was linked to either record cannot join them                                                                                                                                                            |

**An HR Head decides first** (`hr-head-answers.ts`, 409 `merging.hr_head_needed`) in these cases, because a second record must not be a way around the rules:

- The two Memberships do not agree.
- Something about one record was decided, planned or called off by an account that is or was linked to the other, also if it was linked only later. Every decision, called-off plan and Section move stores the account (`recorded_by`, `decided_by`). Null means that it was recorded before that was stored, and counts as if it could be any account.
- The person would have been a Regular Member on other days than one of the records says. Special Regular rests on it.

The HR Head is or was linked to neither record. The Records Officer learns only that one has to decide (`needsHrHead`), and never why: `question` is null for everyone who cannot answer it. An answer holds until something new has **begun** on either record, or until it comes out that the account behind a decision, or behind the answer, belongs to one of the two. A plan that is recorded or called off after the answer must not end it, or the officer would learn of the plan. At the merge, it counts if somebody else recorded it. If an account of the other record did, it does not: the plan gives way, or is back (`asItCounts` in `joined-periods.ts`).

**The list of the HR Heads** has the pairs that are alike and about which one of them has to decide. A pair that was taken for two people, as when the second was registered, or whose names are too different, is not in it by itself (`isListed` of the comparison). The Records Officer who wants to join the two asks an HR Head there (`POST /api/duplicate-pairs/hr-head-request`, `hr-head-requests.ts`), and it stays in both lists until the two are joined, or an officer says again that they are two people.

An import can leave hundreds of pairs. So whatever the list needs to know about a pair is read for all of them at once (`HrHeadAnswers.aboutAll`), never pair by pair. `npm run test:speed -- many-pairs` measures 500.

The comparison has a `state`, which stands for everything that the user saw. If it is another one by the time of the merge, the answer is 409 `merging.changed_meanwhile`, and nothing changes.

In API tests, `support/merging.ts` has `join(officer, { kept, merged })`, which chooses the values of the kept record, and `merge` for one that may be refused. `answerFrom(head, one, other)` is the answer of an HR Head. Members registered on different days need one.

### Adding to a person

A person's details come in parts: `personal`, `contact` and `work`. A new kind of detail is a part of its own, with files, a table or columns, and a translation area of its own, such as `family.json`. Then branches meet in one line, not in one file.

| To add to              | Do this                                                                                                                                                                                                                                                                                                                                                                                                                |
| ---------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| The registration form  | A component in `features/people/register/`, named in `register-page.tsx`. It gets `isWrong(field)` and names its inputs after the fields of the contract, such as `contact.phones.0`, or `work.skillIds[]` for several choices. `draft.ts` reads them, so nothing has to be passed up. Fields that depend on the birth date are shown by `register-page.tsx`, as `FamilyFields` is. Put what can wait in a `<details>` |
| What is sent           | A part of `NewPerson` in `packages/shared/src/people.ts`                                                                                                                                                                                                                                                                                                                                                               |
| Saving                 | `Registration.registerLearner`: checks that can refuse come before the transaction, and everything saved is in it. A check that depends on other people belongs inside, behind a lock                                                                                                                                                                                                                                  |
| How details are stored | `person-details.ts`, which turns the parts into columns and back                                                                                                                                                                                                                                                                                                                                                       |
| The profile            | A `profileTabs` entry in the `feature.tsx` of _your_ feature, with the permission it `needs`. Its `content` gets the `person` and asks the API for the rest by itself. For more in an existing tab, add a component to that tab in `features/people/profile/`                                                                                                                                                          |

In API tests, `support/people.ts` has `YONAS`, 19 years old, `HANA`, who is 10 and brings a new guardian, `register(officer, HANA)` and `moveToSection`, which records a real decision as a new HR Head. That adds someone to the register: the HR Head. Registering `HANA` therefore adds two people. For someone else under 18, begin with `HANA`. `support/family.ts` connects people. In browser tests, `e2e/support/people.ts` fills in the form. In browser tests, `signInAs(page, 'section_head', 'Children')` from `e2e/support/users.ts` signs in as a new user with a role, and `signInAsHrHead(page)` as one who may record decisions.

### Changing a person, and what they were before

`editing.ts` in the people module changes details, and `spiritual-details.ts` those that only HR may see. The contracts are in `@wbssms/shared/editing`. Every change goes through them, or it would be missing from the history.

- **Only what changed is sent**, with the `version` from which the form started. If the record has changed since, the answer is 409 `editing.changed_meanwhile`. The form then reads it again, keeps what was typed, and shows what the other person changed. `<EditablePart>` in `features/editing/` does all of this for any part of the profile.
- **A reason** is needed when something recorded is changed or cleared (`needsReason`), not to fill in what is missing.
- **The history** has the old and the new values, in tables of the people module (`detail_change`, `spiritual_change`), because the audit log may not hold them. It is saved in the transaction of the change. Names are basic details, and everything else in it is personal, the reason too: it may say more than the change. Someone who may see only basic details gets no reasons, and no sign of a save that changed nothing else.
- **Spiritual details** have a version, a history, routes and an audit action of their own, so that nothing about the person tells others that they changed. They are encrypted, past ones and reasons as well, and filled up to one length, so that a copy of the database shows only who changed them and when. Whatever shows any of them calls `recordView` first.
- **Whoever shows personal details**, past ones too, calls `PersonalViews.record`, which logs the view of a child or of a child's guardian. For a list, give it everyone at once.
- **A birth date or phones**: begin the transaction with `Family.lockWithRelatives`, and after the change call `Family.requireFitting`. It calls `requireEssentials` for everyone concerned, and refuses to turn a parent or guardian on record into a child. The Section stays as it was.
- **An age that does not fit the Category** is possible, because the paper with the birth date is right. The API refuses it with `editing.age_unlike_category` until the officer confirms it with `ageConfirmed`. `fitsCategory` in `form-rules.ts` of the membership module says which ages fit: those at which the Form for the Category can be filed, for a Special Regular Member those at which it could be filed more than 20 years ago, and 18 or more for a Candidate who became one by age. The people module asks through `Standings`.
- **A new detail** goes into `EditableDetails`; `editing.test.ts` fails until it can be changed. Its input goes into `features/editing/inputs.tsx`, and its field into a part in `person-part.tsx`.

In API tests, `edit(officer, id, { kebele: '7' })` from `support/editing.ts` changes a person, and `openDetails` gives a save that starts from the record as it is now.

## Membership

The membership module owns who is a Member, under which number, and in what Category and Status. To show or filter these, use the people module, as above. To file a Form, add `MembershipModule`, the default export of `modules/membership/index.ts`, to your `imports` and inject `Memberships`:

```ts
await this.memberships.file(personId, form, access); // { memberNumber }, joins your transaction
await this.memberships.file(personId, form, access, { joinedOn }); // for an import
```

`file` checks the permission and every rule. The other methods serve the routes of the module itself. `form-rules.ts` says who may file which Form and what follows from it; nothing else does.

**Category and Status** are periods, `category_period` and `status_period`, both days included.

- Change them only through `Periods`, and say what led to it: `{ formId, filedOn }` or `{ decisionId }`. What then becomes of the other periods is calculated in `platform/database/periods.ts`, the same for Sections: it ends the one before, and never deletes any. A period that something replaced before it began covers no day, but stays on record, and `replacedBy` says what took its place.
- The database refuses two on the same day (`category_period_overlap`, `status_period_overlap`).
- **A Status with an end is stored together with the one that follows**, such as six months of Probation and then Active. So the Status is right on every day without a job. Give `setStatuses` the whole sequence; only the last may be without an end.
- `probation_ends_on` is when a Probation of fixed length is over. After a transfer-in the Status itself has no end, because Probation lasts until the Permanent Form. Someone is overdue when they are still on Probation after that day.

**Member Numbers** are the letter of the Section at the time, the last two digits of the Ethiopian year of joining, and a count, such as `C190001`.

- A number never changes, and the database refuses to change one. Not the change of Section, of its letter or of the format alters one.
- An administrator chooses a hyphen before the count or none, and 4 to 6 digits. The letter and the year always stay, and the count goes on whatever the format, so two numbers never differ in their form alone. The database compares them without the hyphen (`member_number_unique`). To look one up, do the same: capital letters, no hyphen.
- `MemberNumbers.issue` locks the count of a letter and year until the transaction ends, so registrations with the same letter wait for each other. Call it late and do nothing slow after it. Whoever needs many in one transaction calls `issueAll` once, which goes by letter and year. Calling `issue` in a loop lets two such transactions block each other.
- When a count is used up, `issue` refuses with `membership.numbers_used_up` until more digits are allowed.

**Turning 18.** `ComingOfAge` makes a Child a Candidate as a daily job, from the 18th Ethiopian birthday on, and leaves the Status alone. It leaves out whoever is Terminated; someone readmitted later is a Candidate from the day of coming back. A termination or a return that is still to come changes nothing: until then the person is here. It never changes someone whose birth date is approximate. The source of the new Category is `'age'`: no Form and no decision, which is how the timeline knows. What is planned for later stays planned. Whoever corrects a birth date or imports a Child has nothing to call: the next run finds them. The job never makes a Candidate a Child again. The correction of the birth date does (`Standings.onBirthCorrected`): if it no longer shows that they are 18, the change by age is taken back, and stays on the timeline as one that was replaced. Once a Form or a decision has followed, nothing is taken back, and they are on the list of ages.

No paper says that someone turned 18, so the change does not stop a Permanent Form or a Termination from before it, which may reach the school later. A Form counts from its own day. A Termination takes the place of the change (`undoComingOfAge`), and HR Officers and HR Heads still see the change on the timeline. If the person is readmitted, they become a Candidate again by the same rules.

The Category on the day of a readmission decides what follows a Probation with a last day. Someone who had left as a Child is still one on that day, even if they are 18 by now. So they become Active after the last day by themselves, although the job makes them a Candidate meanwhile, while someone who had left as a Candidate stays on Probation until the Permanent Form. Both are on the list "Turned 18" until then.

**The follow-up lists** in `follow-up.ts` are worked out for today whenever they are asked for. Each has a permission of its own, `follow_up.…`, for the roles that act on it. To show one to another role, add the permission to that role in `access.ts`; the menu, the page and the home page follow.

| List                | Who is on it                                                                                                                                                                                                                                           |
| ------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Turned 18           | A Child or Candidate who is certainly 18 and joined before that, until the Permanent Form. Also a Candidate past Probation without one, who can only come from an old paper. Not an adult who joined with a Temporary Form and is still on Probation   |
| Birth dates         | A Child with an approximate birth date, from the first day on which it leaves open that they are 18. An officer corrects the birth date or, once they are certainly 18, makes them a Candidate from that day on (`POST /api/people/:id/coming-of-age`) |
| Ages                | A Member who is too young for their Category (`fitsCategory`), because a birth date was corrected after a Form or a decision. Not a Child of 18 or older, who is on one of the two lists above. For Records and HR Officers, who can correct it        |
| No guardian         | A Learner or Member under 18 whose primary guardian has died. For Records and HR Officers, who can name another one                                                                                                                                    |
| Probation ending    | A Probation of fixed length, from 14 days before its last day for as long as it lasts, with what ends it. It tells that a decision is planned, so a role that gets this list needs `decision_details.view` as well                                     |
| Section not fitting | Learners and Members whose Section does not have their age today, by the estimate if the birth date is approximate. Also a Learner without a Section from the 4th birthday on, whom only someone with access to the whole school sees                  |
| Old dates           | A Form with a date in an earlier Ethiopian year that one officer put on record alone. See `OldDates` below. The only list with Terminated Members                                                                                                      |

Terminated Members and former Learners are on none of the others. The lists show no birth date or age of anyone who may be a child, because each such view would have to be logged; that is in the profile. `PeopleByAge` in the people module finds people by their age for a query of this kind.

**The date on the paper.** `filedOn` in a `Form` is null for today. `Memberships.file` takes any day until today that `placeFor` and the age allow, and what follows is worked out as if the Form had been in the system since then. `form.is_date_to_check` is set for an old date (`isOldDate`), also by an import for someone who was a Learner on record (`wasLearner`), and taken away by `POST /api/follow-up/old-dates/:id/check`. A correction of the date settles it too, because an HR Head made it. Nothing asks whether a date was checked.

In API tests, `support/membership.ts` has a complete Form of each type, `registerMember(officer, HANA, CHILD_FORM)` and `fileForm`.

### Decisions

An HR Head records what was decided on paper with `POST /api/people/:id/decisions`: a Status, Special Regular, another Section, or that a planned change is called off. `GET` on the same path with `?on=` gives what is possible from that day on, and the page offers nothing else. Both use the same rules: `decision-rules.ts` in the membership module has the spec's table of Status changes, and `SectionMoves` in the people module those for Sections. Nothing recorded can be removed, so the page first shows all that will be recorded (`DecisionSteps`).

**Which day a decision can have** is the same for all three kinds, and only `placeFor` in `platform/database/periods.ts` decides it. The changes of one kind follow each other:

- Not before the person joined or, for a Section, was registered, and at most 12 months ahead. A last day is at most 5 years ahead.
- Not before a change of the same kind that has begun, because that one was decided on what was so then. The day of that change itself is possible: the change then covers no day, but stays on record.
- A change that is still to come gives way for good to one for an earlier day. The page says so first.
- What follows by itself, such as Active after a leave, is part of the same change. So an early return, or a suspension during a leave, replaces both. After the suspension the leave does not go on; it can be recorded again.
- Status and Category do not wait for each other, because paper arrives late: a leave can be recorded from before a later Form. But a Termination cannot be from before the last change of Category that a Form or a decision led to, and no Form makes anyone Regular on a day on which they are Terminated.
- Attendance has no say. Someone who is Terminated from last month may have been recorded as Present since. No decision alters what is recorded about a Session.
- A Form filed for an existing Member, also by an import, follows the same rule. It is a change of the day on which it is filed, even if Active follows only when a fixed Probation is over. It leaves what is planned for later as it is.

**A planned change**, which has not begun, can be called off with a reason (`Plans`, and `SectionMoves.callOff`), the last one of each kind first. What was so before it goes on as was decided, and the plan stays on the timeline. Until it begins, only HR Officers and HR Heads (`decision_details.view`) see that it is planned. For everyone else use `withoutPlans(periods, today)`: leaving the plan out is not enough, because the end of the period before it also tells of it. Lists and searches show today. Whatever shows people on a later day must hide plans too, as the Roster of a later Session does.

**Nobody decides about themselves.** A System Administrator links accounts to people on the user's page (`linked-people.ts` in the identity module), but not their own. `objectionToDeciding(accountId, personId)` refuses whoever is not linked to anyone, and whoever is or _ever was_ linked to this person, so taking the link away does not help. Several accounts can belong to one person, and each is refused. It cannot know about an account that was linked to the wrong person, nor about a second record of the HR Head, until the two are joined: that carries every link over, past ones too. The log has actions of its own for the links of HR Heads, `identity.hr_head_linked` and `identity.hr_head_unlinked`, so that a wrong one can be found.

**Nor does anybody file their own Form, correct their own attendance, or commit an import row about themselves.** For whatever else officers do for others and nobody for themselves, call `linkedPeople.requireSomeoneElse(personId, permission)`: it answers 403 `app.own_record`, logged like any refusal. It counts links that have ended, but lets through an account that is linked to nobody, so the guide says to link every officer, and the import page reminds them. `linkedPeople.own()` is for telling the page beforehand (`isOwn`).

**Special Regular** takes more than 20 Ethiopian years as a Regular Member: every day in the Category Regular, except while Terminated. Only what is on record counts. So an import must begin the Category Regular on the day on which someone really became Regular, not on the day of the import. If it is still to come and a decision about the Status leaves too few years, or the person Terminated on that day, it is called off with that decision, and the page says so first.

**Reasons and references** are in the field group `decision_details`, for HR Officers and HR Heads. The other roles that see basic details get the timeline (`GET /api/people/:id/timeline`) without them, and without changes that never applied. Seeing them is logged as `membership.decision_details_viewed`. In the audit log, every decision is `membership.decision_recorded` with the one field `decision`, so that Auditors do not learn of which kind it was. Keep it so for whatever else is decided about a person.

In API tests, `support/decisions.ts` has `signInAsHrHead`, each kind of decision, such as `leave('2026-12-20', '2027-01-08')`, `record(head, id, ...decisions)`, which fails if one is refused, `answerTo` for a refusal, `callOff` and `periodsOf`. `setCategory` and `setStatus` in `support/membership.ts` write to the database, and are only for what no decision could bring about.

### Corrections of a Membership

An HR Head puts right what was copied wrongly from the papers with `POST /api/people/:id/membership/corrections`; `GET` says what can be corrected. For something that changed later, there are decisions and Forms.

- `history.ts` takes a Membership apart into the **steps** that led to it: Forms, decisions and turning 18. `Corrections` changes a step, and `afterCorrection` goes through all of them once more by the rules in `form-rules.ts` and `decision-rules.ts`. A step from which the same follows as before keeps its periods, also where an import had a paper that says otherwise. So a new rule for a Form or a decision needs nothing here.
- If a step that has begun is no longer possible, the correction is refused (`membership.later_rests`). A plan is called off, with the reason of the correction.
- Nothing is overwritten. The rows that no longer count, a Form, a decision or a period, have `corrected_in`, and new ones take their place. **Whoever reads those tables leaves them out**; `Periods` does. Their periods cover no day.
- `correction.changes` has the old and the new value of each fact, for the timeline. The audit log has only that something was corrected.
- The Member Number stays. The rest of the row in `membership` follows the first step.

In API tests, `support/corrections.ts` has `corrected(head, id, ...corrections)`, `answerToCorrection` for a refusal, and `correctionsOf`.

## Member Cards

The cards module owns the codes on Member Cards. It uses the people module; the membership module uses it. To look up what was scanned, add `CardsModule`, the default export of `modules/cards/index.ts`, to your `imports` and inject `CardCodes`:

```ts
const found = await this.cardCodes.find(scanned); // { personId, cancelledAt }, or undefined
await this.cardCodes.giveTo(personIds); // joins your transaction; leaves alone whoever has a code
```

- `forPrinting` locks the codes until your transaction ends, so that no card is printed with a code that is being cancelled.
- `find` says why a card is refused: undefined is a code that was never issued, and `cancelledAt` is set on a cancelled one, whose owner is still known. Ask the people module for the rest, such as whether the person has left. It does not check who is asking.
- **Everyone gets a code when they are registered**, because the module takes part in it through `Newcomers` of the people module: whatever makes someone a Learner calls `newcomers.registered([personId])` last in its transaction. With `{ isLogged: false }` the caller logs the codes in entries of its own. A Form or a printed card gives a code to whoever has none that works. `giveTo` takes thousands of people at once.
- A person has at most one code that works (`code_one_active`), and keeps it when they become a Member. A cancelled one is kept without its encrypted token, so it can be neither printed nor revived. To issue a new code, cancel the old one and print.
- **What the QR code holds** is 26 random characters, stored as a SHA-256 hash and encrypted. Never log it, put it in an answer or show it on a screen: only the printed card has it. Scanned text is as secret, so take it in the body of a request and never in its path.
- To move a code to another person, as a merge does, change its `person_id`. It stays readable, because it is encrypted for the place `cards.code:<id of the code>`. If both people have one that works, the second becomes an extra (`is_extra`): it is never printed again, and cancelling stops both.
- A card is only for Learners, and Members who have not left. One file holds at most `MAX_CARDS_IN_FILE`; `npm run test:speed -- large-section` measures that many.

In API tests, `support/cards.ts` has `print`, `printed` and `codesOf`, and `support/read-cards.ts` reads the text and the QR codes of a PDF file with programs that had no part in making it.

## Files that the API makes

- **PDF**: `makePdf` in `platform/pdf.ts` gives an A4 file with the font for both languages. Place text by hand, with `mm(...)` for the position; `doc.table()` is slow. After each page, `await rest()`, so that others are served meanwhile. The font is not the one of the web application, whose files have no English letters beside the Amharic ones.
- **Texts**: `textsIn(user.preferences.language)` in `platform/texts.ts` reads the translation files, also for `formatDate` and `nameOf`.
- **The answer**: put `@ReturnsFile('application/pdf')` on the route and return `fileToSave(...)`, both from `platform/contract.ts`. Several types can be given, and another kind of file is a value of `FileType`. Its name must not name a person. **Nothing filters a file**: check the access in the handler, for every person in it, and log what was given out. For a report, `ReportFiles` does both.
- **In the web application**, `saveFile('POST', '/cards/print', body)` from `api.ts` saves the file among the user's downloads.

## Reports

`ReportFiles` from the reports module turns every report into Excel, PDF or CSV. Say what is in it, and it does the rest: the layout, the check of the access, the log and the name of the file.

```ts
return this.reportFiles.make(
  { report: 'attendance_list', format, day, search, filters },
  user,
  access,
  async ({ t, showDate }) => ({
    title,
    about: [[t('reports:day.label', {}), showDate(day)]],
    tables,
  }),
);
```

- **Tables**: a `PeopleTable` takes the person as on the day of the report, and writes the name and Member Number itself. `ReportFiles` requires `reports.view` in the Section of that day for each person, and `personal_details.view` in the Section of today for each row with `isDetailed`. A `CountTable` is not checked, so **never name a person in it**, nor in `about`. Someone with `reports.view_totals` alone gets only files that name nobody.
- **Read inside the function**, not before: only a few files are made at once, and the others wait without holding thousands of people in memory. That is one file on a computer with fewer than four processors, and otherwise two (`turns.ts`). The next turn goes to the user who had none for the longest time.
- **The file is made in a worker thread** (`make-file.ts`), so that drawing thousands of rows holds up nobody else. What the function gives must therefore be plain data, without functions or classes. It is stopped if it takes a minute or too much memory.
- **While a file is on its way**, things may change, so `ReportFiles` looks again when its turn comes and just before it is given out. Someone who is not signed in any more, or lost anything that they could do when they asked, gets no file: a file that is being made at that moment is thrown away. Once it is being sent, it is given out. So `make` needs a request behind it, and the function may go by the `access` with which the request began.
- **One user** has one file made at a time and at most three more waiting; the next is refused with `reports.too_many_files`. A test that asks for more at once needs several users.
- **Whoever leaves** before the file is given out, such as by closing the page, leaves the line at once, and a file that is being made is stopped. The log then has `reports.export_stopped` with the report, format, day and filters, and neither an export nor views. A file whose sending has begun stays logged as exported, because nobody can tell how much of it arrived.
- **The log** has `reports.exported` with the report, its format, day, rows and filters. A typed text is logged only as `searchedText`, because it may be a name or a phone, and a Category or Status as `SENSITIVE`: the entry tells that the filter was used, and its value is stored nowhere. With such a filter `rows` is `SENSITIVE` too, because the log says who was checked in, so the number could tell of whom the value holds. Give a filter that says something about people `SENSITIVE` as its value, and `ReportFiles` does the rest. Personal details are logged as a view of each child too. A new report needs a text at `reports:names.<report>`, and a new filter one at `reports:fields`.
- **Text that a spreadsheet would run as a formula** gets a `'` in front in CSV. In Excel each cell is written as text or as a number, so nothing is needed. Write phones with `shownPhone`.

**Members and Learners** are counted in three columns that share nobody: Members, terminated Members and Learners. Each of the four tables adds up to the same total, which is also the number of people in the list and in the file.

- **The day** decides Section, Category, Status and age, also for people who have left or moved since. Everything else is as on record now. Before the first record the numbers are zero.
- **A day to come is refused** to everyone (`MemberReports.dayOf`), so no report can give away a [planned change](#decisions). Do the same in a new report, or use `withoutPlans`.
- **After a move**, the head of the Section before still finds the person on the days before it, without personal details. Their gender is counted as "In another Section now".
- **An Auditor** gets the totals of the whole school (`/api/reports/school/totals`) with no filter except the day. With filters, a total of one or none would answer a question about a person, such as whether the holder of a Member Number is suspended. Keep it so in other reports for Auditors.

`npm run test:speed -- large-report` measures files with 5,000 people, how long others wait meanwhile, and the memory that many reports hold.

### Attendance reports

`AttendanceFigures` in the attendance module counts, and is the only place that does. The person's history, the reports and the files all ask it, and a report that counts attendance must do so too. `attendance-agrees.test.ts` compares every one of them, and the pages of the Sessions, with a plain count of random data. `npm run test:speed -- large-attendance` measures them with 5,000 people and three years of Sundays while cards are scanned.

**The rate** is `attendanceRate`: Present and Late, divided by Present, Late and Absent, in whole percent. Nothing else may work it out.

| Case                                               | What counts                                                                                                                                                  |
| -------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Late                                               | Came                                                                                                                                                         |
| Excused                                            | In neither half, so it changes no rate. It is shown as a number of its own                                                                                   |
| Nothing but Excused, or nothing at all             | No rate (`null`, shown as No data), which is not 0%                                                                                                          |
| Not expected, such as at an open Program           | `visits` if they came, and no part in the rate                                                                                                               |
| Session scheduled, never opened or still open      | Not counted                                                                                                                                                  |
| Closed or locked Session                           | On the day in Addis Ababa on which it begins, also if it goes on after midnight                                                                              |
| Corrected record                                   | As it is now                                                                                                                                                 |
| Record without a status                            | Not counted: the person was not expected and did not come, or the record belonged to someone who was merged into another                                     |
| Joined, left, moved or went On Leave in the period | Each record keeps whether the person was expected, and in what Section, from the closing or the last correction. A decision recorded later changes no report |

**Absent in a row** (`missedInARow`) is how often someone was Absent since they last came _as expected_, by the end of the period and over all Programs in the report. Excused neither counts nor ends it, and a visit does not end it. It also goes on over a termination and a readmission: nobody is expected in between, so the Absents from before still count until the person comes again. Whoever was expected fewer times than the filter asks for is not found. The spec does not define this; it is a choice made here.

**Who sees what:**

- With `reports.view` in some Sections only, a record counts if it is of one of those Sections and the person belonged to one of them on that day, by the decisions on record now. That is what the page of the Session shows them, so no difference tells of a move that was recorded later.
- **Auditors get months, not Sessions.** Who was On Leave or Absent must not follow from a number, nor from how it changes: the log tells them whose record was corrected or merged, and which Session was closed. So `SchoolMonths` in the attendance module takes an Ethiopian year and nothing else, and gives one number for all who did not come. It gives no rate, because Absent could be worked out from it. If fewer than 10 people were expected in a month, that number is left out, also from the total. Add no filter to it. The days of Pagume belong to Nehase.
- **A month is written once**, by a daily job, into `attendance.school_month`, which the application can neither change nor delete. That happens when the month is over and nothing in it can be opened, entered, or corrected any more: a closed Session goes by the last day to correct that was stored at its closing, and every other one by the setting of today. Until then the page only names it. **Once a month is stored, the attendance of its Sessions does not change**: a correction and a later entry are refused with `attendance.month_stored`, whatever the setting says by then, so the reports for officers go on saying what the Auditors were told. Only later merges and late closings are not in it, though they are in the reports for officers. A Session that is left open holds up its month for 30 days after its last day (`DAYS_FOR_OPEN_SESSIONS`), and is then left out for good; one that is closed by then is counted, at once if its last day to correct has passed. Months from before this was introduced are stored by the first run, as they are on record then. Each month is stored by itself and without a lock, so nobody waits for it, and a run that is interrupted is continued by the next one. In API tests, call `system.runDailyJobs()` first.
- Operators and System Administrators get nothing.
- `missedInARow` in a filter is logged as `SENSITIVE`, and so is the number of rows; see [Reports](#reports).

## Attendance

The attendance module owns Programs, Sessions and the records of who came. Its parts:

| File                   | What it decides                                                                                                                                                                                                                |
| ---------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `attendees.ts`         | The Roster: `isExpected` is the whole rule, and `ifMissing` says what follows for whoever did not come. Also whose names a user sees, and the name search                                                                      |
| `attendance-window.ts` | When attendance can be taken: from 3 hours before a Session begins until 12 hours after. The only place with these two limits                                                                                                  |
| `admission.ts`         | Who can be recorded as having come: not Terminated Members or former Learners, nor people who are only a relative                                                                                                              |
| `check-in.ts`          | `byName` and `byCard` are the only ways in which someone is recorded as having come at the door. Both judge who is Late, answer a repeat with the first record, and tell of a Suspended Member                                 |
| `sessions.ts`          | The states of a Session. `whileOpen` runs work that is allowed only while it is open and within the window, and that holds up its closing until the work is done. `whileCorrectable` does the same between closing and locking |
| `closing.ts`           | What closing stores                                                                                                                                                                                                            |
| `corrections.ts`       | What can be corrected                                                                                                                                                                                                          |
| `later-entry.ts`       | Who came to a past Session, entered from a paper list. The third way to be recorded as having come                                                                                                                             |
| `locking.ts`           | Until when: the last day on which a Session can be entered later or corrected, and the month that ends both                                                                                                                    |
| `merge.ts`             | `AttendanceMerge`, for joining two records of one person                                                                                                                                                                       |
| `programs.ts`          | `coversProgram`: someone limited to Sections runs a Program only if every Section of it is theirs, and never an open one. `requireProgram` refuses the rest                                                                    |

- A Session is on the day in Addis Ababa on which it begins: `dayOf(session)`. The Section, Category and Status of that day decide who is on the Roster, whom a Section Head meets and who is refused as Terminated, also when the Session is read later. Until that day comes, only HR Officers of the whole school see the Roster as it is planned; for everyone else it is that of today. So ask the people module with `dayOf(session)`.
- Attendance is taken only within the window of `attendance-window.ts`, both ends included. Opening, check-in, the name search and the names for operators are refused or withheld outside it, with `attendance.too_early` or `attendance.too_late`. Do every kind of check-in through `CheckIn`, and whatever else belongs to the door through `whileOpen`.
- The state of a Session does not change when its window ends: one left open stays Open and takes no attendance, but can still be closed. For a page, `Session.attendance` has the two moments and where the present one is.
- Someone with `sessions.run` but without `basic_details.view` gets names only while the Session is open and within the window. The API then counts the others in `withheld`.
- `POST /api/attendance/sessions/:id/scans` takes what a camera read. A refused card is an answer with status 200 and `outcome: 'refused'`, so that it can say whose card it is. `record` in it says that the person is recorded already, perhaps by a newer card. Someone who is neither a Learner nor a Member is not named, because the name search does not find them either. A Session that takes no attendance is an error, as elsewhere, and so is a card that a Section Head may not know of: it gets the same 403 whatever is wrong with it.
- What was scanned and the name that was searched for are in the body of a request, never in its address, and in no log.
- Each name search is logged as `attendance.people_searched` with the number of results. The searched text is never logged. The status and reason of a record are `sensitive` in the log.
- For a time at the school, use `momentAt('2026-12-27', '09:30')`, and `daysAfter` and `startOfWeek` to count days.

### The scanner

`features/attendance/scanner/` in the web application. The picture never leaves the browser.

| File             | What it does                                                                                                                                                                                                    |
| ---------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `camera.tsx`     | Turns the camera on and off, explains why there is none, and says several times a second which codes are in sight                                                                                               |
| `decoder.ts`     | Reads the codes with `zxing-wasm`, whose `.wasm` file is built into our own application. Without `locateFile` it would come from a public server. Also says if something like a code cannot be read             |
| `scans.ts`       | Makes one scan of each time a card is shown, sends one at a time and waits at most 8 seconds. So an answer always belongs to the card shown last. Its constants say when a result goes and when there is a hint |
| `last-scans.tsx` | The last three scans, kept only while the page is open. They are shown in the place of a result, because the picture must keep its size: a code that is cut off cannot be read                                  |
| `result.tsx`     | Says what came of it. Only an answer of the server that fits the contract is a success; everything else is "Not confirmed"                                                                                      |
| `sounds.ts`      | A sound for each kind of result. Browsers play them only after a tap                                                                                                                                            |

- `zxing-wasm` brings only its own licence. Those of zxing-cpp and whatever else is compiled into the `.wasm` file are in `third-party/`; look there after a large update.
- The proxy allows the camera with `Permissions-Policy`, and the decoder with `'wasm-unsafe-eval'` in its Content-Security-Policy; see [What a page may load](#what-a-page-may-load).
- Browser tests: `installCamera(page)` in `e2e/support/camera.ts` gives a page a camera, `hold(page, picture)` holds a card to it, `pictureOfCard(pdf)` makes the picture from a printed card, and `heard(page)` has the tones. One test uses Chromium's own camera with a film.
- A result goes 4 seconds after its card was last in sight, or 2 if a code that cannot be read is there instead, and at once when the connection is lost. A failed scan stays then, because it says so itself. The next card that can be read replaces a result, but not before it has been on the page for 0.8 seconds, or the answer to a slow scan would never be seen. Someone who holds up a card later than that waits for nothing.
- `npm run test:speed -- busy-door` measures scans with 5,000 people and 20 staff at work.
- `docs/scanner-trial.md` says how to try it with a real phone.

### Closing, correcting and locking

**Closing** (`POST /api/attendance/sessions/:id/close`) is for everyone with `sessions.run` for the Program, from the beginning of the Session on, and has no end. In one transaction it gives everyone on the Roster who has no record one that says Excused, if they were On Leave on the day of the Session, or Absent. At an open Program it adds nobody. It cannot be undone.

- **From then on nothing is worked out again.** Each `record` keeps `is_expected` and `section_id` as they were at closing, so no decision, move or registration changes a closed Session, even one with effect from an earlier day. Read these columns for a closed Session, never the Roster of today. How the reports count them is in `attendance-figures.ts`, and nowhere else.
- **A Session left open** is listed above the Sessions of every week, for everyone who may run it, until someone closes it (`GET /api/attendance/left-open-sessions`). It never closes by itself, because nobody would know whether attendance was really taken.
- **A Session that was never opened** is shown as Not opened once its window is over. It cannot be closed, marks nobody Absent and counts in no report, so nobody has to dismiss it.
- **A past Session that is not closed** can be entered from a paper list by whoever has `attendance.correct`, whether it was opened or not: `POST /api/attendance/sessions/:id/later-entry` with a reason, then `/people` for each one. It then counts as Open, with `enteredLater`, and is closed like any other. `canEnterUntil` is the day on which it would lock if it were closed now: `lastDayToChange` in `locking.ts` is the one rule for both, here with the setting of today. Put whatever belongs to this through `whileEntering`. `SchoolMonths` waits for the same day, so no stored month misses a Session that could still be entered, and once its month is stored nothing is entered, even if a higher setting would allow it again.
- The log has one entry for the closing and none for each person, because those would tell an Auditor who did not come.
- **Numbers tell too.** With one person missing, one Excused says who is On Leave. So whoever may not see basic details in the whole Program, such as an operator, gets one number for everyone who did not come, and `excused` is null. Someone limited to the Sections of the Program gets the numbers of those whom they may see, and `withheld` counts only people of other Sections who came: otherwise a difference would tell that somebody who has moved since was missing. Do the same wherever attendance is counted (#25).

**Correcting** needs `attendance.correct`, which only HR Officers have. To let Section Heads correct their own Sessions, add it to their list in `access.ts`: the handler keeps to Sections already.

- The officer says whether someone came: Present or Late. For whoever did not, only what `ifMissing` gives is accepted, by the decisions on record _now_. So a leave that was recorded too late can turn Absent into Excused, but nobody is excused without one. Someone who was not expected gets no status at all: the record stays with `status` null, and only those who may correct see it.
- The page tells the officer where `ifMissing` differs from what is stored. Nothing is corrected by itself.
- Whoever has a status can be corrected to have come, whatever was decided since. For anyone else the rules of check-in apply.
- A correction judges the person by the decisions on record now, also whether they were expected and in what Section. Without a correction a closed Session does not change.
- `correction` keeps every old value with the reason, the user and the time, in the order of `sequence`. Others see only that a record was corrected. How and when someone was checked in stays in the record.
- The name search for adding someone is a route of its own that also needs `attendance.correct`, so operators find nobody after closing.

**Locking** counts from the day of the Session, not from that of its closing: it can be corrected on its own day at the school and on as many whole days after it as the setting says, and is locked from the next midnight there. One that is closed later than that is Locked at once.

- **The day is fixed at the closing.** `Sessions.close` stores it in `session.last_day_to_correct`, by the setting of that moment, and whatever asks whether a Session is Locked compares that day with today. So a change of the setting applies only to Sessions that are closed after it. It never unlocks or locks a closed one, and the settings page says so. Do not work the day out again from the setting.
- **A stored month locks too.** A Session whose month is in `school_month` is shown as Locked, and one that is not closed has no `canEnterUntil`, whatever its day (`isKeptByMonth`). See [Attendance reports](#attendance-reports).
- A Session that was closed before the day was stored has none. The daily job of `SchoolMonths` gives it one by the setting of that night, because a migration of this module cannot read the settings. Until then it is read by the setting of today.
- Put every change to a closed Session through `whileCorrectable`, which looks at the clock when its turn comes.

**Joining two people** is no correction, and is possible in every state. `AttendanceMerge.moveAll(from, to)` is the last step of [a merge](#joining-two-records-of-one-person). It checks no permission and logs nothing: `merges.ts` does both.

- Where both are on record, whoever came is kept. If both came, or neither did, a correction beats what was not corrected, the later one if both were, and then the earlier check-in counts. The one that is kept was expected if either was, in the Section of that one. The other record stays with `from`, without a status, and `status_before_merge` keeps what it said.
- **The order of locks**: first people (`Duplicates.recording`, `people.lock`, `Family.lockWithRelatives`), then whatever else belongs to them, such as card codes, then `moveAll`, and after it nothing that others could hold while they wait for a Session. `moveAll` locks the whole table of Sessions: it waits for each check-in, closing and correction under way, and holds up the next ones until your transaction ends. So call it as late as you can, do nothing slow after it, and never call it inside `whileOpen` or `whileCorrectable`.
- For the same reason, work inside `whileOpen`, `whileCorrectable` and closing must lock no person and nothing else that a merge locks first. Reading them is fine, because it waits for no lock.
- Someone merged away is on no Roster, and an old id or card checks in the one who was kept: `Admission.requirePerson` asks for `people.presentId`. So go on with the `id` of the person it gives, and not with the one that was sent.

In API tests, `support/attendance.ts` has `createProgram`, `createSession`, `openSession`, `findByName`, `checkIn`, `closeSession`, `correct`, `enterLater`, `enterPerson` and `attendanceAt`, which gives everyone's status by given name. The clock starts at 12:00 on 20 December 2026, so a Session of that day can be opened if it begins from 00:00 to 15:00.

## Import

The import module owns the files in which volunteers typed paper forms: the template, the check, and the holding area (`import.batch`, `import.row`, `import.possible_duplicate`). **Checking never touches the register.** Only a commit by a Records Officer does.

| File               | What it does                                                                                                                                                                                                                                                                                      |
| ------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `workbook.ts`      | Reads an `.xlsx` file that may be hostile. Decides by content, not by name; refuses macros, embedded files, DOCTYPE, columns beyond the last of Excel, and more than 64 MB, 500,000 cells or 20,000 merges; never runs a formula. A cell that is damaged is a problem of its row, not of the file |
| `file-reader.ts`   | Runs it in a worker thread, two at once, each with a limit of 10 seconds and of memory, so that a bad file costs only itself                                                                                                                                                                      |
| `people-sheet.ts`  | Finds the sheet, its headings and its rows, and leaves out the example of the template                                                                                                                                                                                                            |
| `read-row.ts`      | Turns the cells of a row into what registration would be sent, and names each cell that cannot be read                                                                                                                                                                                            |
| `row-checks.ts`    | Applies the rules of the register, and compares everyone with the register and with each other                                                                                                                                                                                                    |
| `template.ts`      | Makes the template from `ImportColumn`, the translation files, and the lists and Sections of today                                                                                                                                                                                                |
| `row-decisions.ts` | What an officer decides about a row: who is whom, or that it is left out. Also the comparison, and the file and row from which a person came                                                                                                                                                      |
| `identities.ts`    | Who is the same person, across the rows of a file and the register, after all answers                                                                                                                                                                                                             |
| `commit-plan.ts`   | Decides for each chosen row whether it enters, belongs to someone on record, or goes back. Saves nothing                                                                                                                                                                                          |
| `commit-rules.ts`  | Gives the planner the rules of the register, as they are today                                                                                                                                                                                                                                    |
| `commits.ts`       | Saves a plan in one transaction, logs it, and sends back the rows that no longer fit                                                                                                                                                                                                              |

- **There are no rules of its own.** `NewcomerChecks` of the people module and `newcomer-rules.ts` are what registration uses; `checkExistingMember` of the membership module puts the rules for Forms, `StatusDecision` and `placeFor` together for someone who is a Member already; `Duplicates.known()` decides who may be the same. A new rule belongs there, and the import then has it as well.
- **A column** is a value of `ImportColumn` with a name, an explanation and a need in both `import.json` files. The heading in the file is the English name.
- **A problem** is a column and a code, never the value. Its text is at `<area>:errors.<reason>`, also for the refusals of the people and membership modules.
- **What is known only roughly**: joining and a Status get a day in that year which the rules allow. Regular since gets the last day, so that nobody becomes Special Regular too early.
- **States**: `error` before `duplicate` before `ready`, so each row counts once. An officer makes a row `left_out`, and a commit makes it `committed`, which is final.
- **The guardian** in a row is taken for someone else without a question (`isSame`), so that brothers and sisters share one, only if exactly one person is alike, with the very names and a phone in common, on record or in a row without errors, and could be the parent by age (`couldBeParent` of the people module). Otherwise it is a question, also about two people whom an officer told apart. Two people who name each other as the guardian are an error in both rows.
- **Old paper IDs** are compared by `paperIdKey`, only here. The same one on two people is a question for the officer (`old_paper_id`), and so is a Member Number typed as one (`member_number`). Registration does not ask about them.
- **Dates**: `ImportRow.dates` has each date as it was understood, worked out from the cells when the rows are read. `asGregorian` is there if it makes sense only as a Gregorian date.
- **Who may see it**: Records and HR Officers of the whole school, with `import.upload`. An upload, each view of rows and each download is logged with the id of the batch. The name of the file may name a person, so it is never logged.
- **Speed**: `npm run test:speed -- large-file` checks 5,000 rows while others register people, and 5,000 rows that are alike, as when a row is dragged down the sheet. `KnownPeople` compares names once for all namesakes. Pass `most` to `matchesOf` if only so many are listed: otherwise a file of namesakes makes millions of matches.

### Committing

`POST /import/batches/:id/commits` takes the numbers of rows, and needs `import.commit`, which only a Records Officer has.

- **One transaction for all chosen rows**, within `Duplicates.recording`. If it fails or the server stops, nothing of it is in the register, and the same request can be sent again. Rows that were committed before are only counted (`before`), so nobody is added twice.
- **Every rule is asked again**, because the register may have changed since the check. A row that no longer fits goes back as `error` or `duplicate`, and is named in `waiting`. The others enter.
- **How long others wait**: `npm run test:speed -- commit-large-file` commits 5,000 rows while others work, and prints how long each of them waited. Whoever registers someone waits until the end. Scans and views go on. Member Numbers are issued last, because a Form with the same letter and year waits from then on.
- **"The same person" changes nothing on record.** Three things can still follow from it: someone who is on record only for another person is registered under their id, and only what is missing is added; a Learner becomes a Member if the paper says so and no decision of the HR Head is needed, or else the row goes back with `import.needs_decision` (`neededDecision` asks what the paper would record); and several rows of one person add them once. Whatever else such a row says about a Membership, a guardian or a consent is not taken over, and a notice says which: `membership_not_taken`, `guardian_not_taken` or `consent_not_taken`.
- **A Learner on record whose Status or Category took a decision**: file the Form by hand with the date on the paper, and let an HR Head record the rest.
- **Nobody commits a row about themselves**: one whose person is, or was ever said to be, the user goes back with `import.own_record`, and another officer commits it.
- **Several rows of one person** (`one-person.ts`): if they say different things about the Membership, all of them go back. Otherwise the details come from the row with the Membership, or the first one. A guardian and consent are taken from the first row that has them, and a row with others gets a notice. A row that is committed after another one of the same person is compared with it: it goes back if it contradicts the Membership, and otherwise changes nothing.
- **The guardian of someone who was on record only for another person** takes the place of the present primary guardian, as by hand (`Family.giveGuardian`). The row then has the notice `guardian_replaced`, and the comparison names the present one before the officer answers. A row that names the present one is accepted. One that names another relative, such as a sister, goes back with `import.guardian_is_relative` until she is made the primary guardian in the profile.
- **An import cannot be undone.** Mistakes are corrected as for anyone else: in the profile, by a decision, or by joining two records.
- **Where someone came from** is in `import.row`: `person_id` and `guardian_id`, with the commit. `GET /import/origins/:personId` shows it to officers and Auditors. When two people are joined, `import-merge.ts` moves both columns to the one who is kept.
- **The order of locks**: a commit and an answer about a row enter `Duplicates.recording` before they lock rows of a file. Whatever else locks those rows has to do the same.
- **The audit trail** has one entry for the commit, and one for each person who is new, became a Member or was named as a guardian, with the batch and the row. An answer that somebody on record is the same person has an entry about them (`import.same_person`, `import.same_guardian`), and so does taking it back. The name of the file may name a person, so it is not in the log and no name for `import.batch` is registered with `RecordNames`. An Auditor who opens the entry of a person sees it from `GET /import/origins/:personId`.

To record thousands of people elsewhere, use what the commit uses: `MassRegistration` of the people module, then `MembersOnPaper` of the membership module last. Both have the rules of registration, but ask them for everyone at once. They return what belongs in the entry of each person, and the caller logs it.

In API tests, `support/spreadsheets.ts` has `peopleFile({ ...HANA_ROW, phone: null })`, `workbook` for other sheets, `check`, `rowsOf` and `problemsOf`, and to go on from there `decide`, `commit`, `tryToCommit` and `importPeople`.

## Audit trail

Inject `AuditTrail` from `modules/audit/index.ts`; no import into your Nest module is needed. The user and the time are added by themselves.

**A change** is recorded in its own transaction, so that both are saved or neither. Outside one, `recordChange` throws.

```ts
await this.database.transaction(async () => {
  // ... save the change, then:
  await this.audit.recordChange({
    action: 'people.details_changed',
    recordType: 'people.person',
    recordId: person.id,
    personId: person.id,
    changes: changesBetween(before, after, { sensitive: ['phone'] }),
  });
});
```

**Anything else** that must be logged, such as a view of sensitive details or an export, uses `recordEvent` with the same fields except `changes`. It also works in a request that only reads. Wait for it before answering, and record a view only if the user may see the details:

```ts
if (access.may('spiritual_details.view', person)) {
  await this.audit.recordEvent({
    action: 'spiritual.details_viewed',
    recordType: 'people.person',
    recordId: person.id,
    personId: person.id,
  });
}
```

- `personId` is the Person whom the entry is about. Set it whenever there is one, also when the record is a card or a Session. If there are several, write an entry for each, all at once with `recordChanges` or `recordEvents`: one by one, a thousand entries take seconds.
- `sensitive` names the fields whose values must not be stored; the log then shows only that they changed. Everything about someone's standing is personal too: Category, Status, Section, the dates of each, and why they changed. Use `'all'` for a record whose every field is personal, or `SENSITIVE` for a single value. `details` and `recordId` are stored as they are, so never put a name, a phone number or free text in them.
- Every `action` has a text at `<area>:audit.<what_happened>` and every `recordType` at `<area>:records.<kind>`. `test:web` finds missing ones, if you write them as plain strings.
- Every field in `changes` and `details` has a text at `<area>:fields.<field>`, where the area is that of the `action`. A test system that stops with one missing in its log fails the test.
- Values are shown as they are, except dates, moments and yes or no. If a field holds codes, such as `hr_head`, point at their texts: `"values": { "role": "$t(identity:roles.{{value}})" }`, the same in both languages.
- Sign-ins, sign-outs and refusals are already logged.

### In the audit log

Auditors search the log at `/audit` (`GET /api/audit-log/entries`). New actions and record types appear in its filters by themselves, as soon as there is an entry with them.

Entries hold only ids. The module that owns a kind of record can tell the log what people call it. It registers this in the constructor of one of its services, as `identity/users.ts` does with usernames:

```ts
constructor(@Inject(RecordNames) names: RecordNames) {
  names.register('settings.section', { namesOf: (ids) => this.#namesOf(ids) }); // a Map by id
}
```

The name also stands for an id among the changed values, such as the Section of a role.

**Member Numbers** come in the same way, from the membership module . It registers `people.person` with `namesOf`, which gives the Member Number of each Person, and `idOf`, which gives the Person with a Member Number. Nothing else needs to change: the log then shows the number wherever an entry is about a Person, and the Person filter accepts it beside the id. **Never register a person's name**: Auditors may not see names.

`npm run test:speed -- large-audit-log` checks the speed with 100,000 entries. Put `AUDIT_LOG_SIZE=1000000` before it to measure the target itself, one second with a million, and see each time with `--reporter=verbose`.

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

Each test gets a `system` of its own: the real API, a clone of a migrated database, and the first System Administrator. That takes about a tenth of a second. For many small cases on the same data, such as the access table, start one with `startTestSystem()` in `beforeAll` and stop it in `afterAll`. Put helpers that prepare data in `test/support/`, one file per module, and let them work through the API. `signInWith(system, { role: 'section_head', sectionId: YOUTH })` in `support/users.ts` gives you a user with any roles, and `auditEntries(system, action)` in `support/audit.ts` what was logged. `whileChangesWait` makes changes meet that must not overlap. A test system starts without two rules that would get in the way: System Administrators need no two-step sign-in, and sessions do not end when the clock moves on. `system.protectAccounts()` turns them on, in browser tests too. `queryAsOwner` is only for what must be true of the stored data itself, such as a hash or a refused deletion.

### The clock

`Clock` is the only source of the present time; ESLint refuses `new Date()` and `Date.now()` in the API. In tests it stands still at 2026-12-20 09:00 UTC until you call `system.clock.set('...')` or `system.clock.advance({ days: 1 })`.

### Browser test

Import `test`, `expect` and helpers from `e2e/support/test.ts`. Every test runs on a computer and a phone screen, and in Firefox. Skip one in Firefox only if it needs a tool of Chromium. `CHANNEL=chrome` or `CHANNEL=msedge` runs those for a computer and a phone in the browser that is installed. A worker's tests share one system, so create what you need under names of your own. A file whose tests leave something that cannot be put back, such as a month stored for the Auditors, takes a system for itself with `test.use({ ownSystem: 'why' })`. `system.setClock('...')` moves the clock. Make names with `uniqueName('bekele')`. Call `expectAccessible(page)` on every new screen. A page error, a missing translation or something that the [Content-Security-Policy](#what-a-page-may-load) refuses fails the test. Keep these to complete journeys: rules belong in API tests.

`e2e/every-screen.spec.ts` opens every route and every tab of the profile in both languages. It checks the WCAG rules that a program can judge, that nothing is too wide at a zoom of 200 % and 400 %, that no English is left in Amharic, and that the Tab key reaches every control in order and shows where it is. A new route fails there until you add it to the list, with a role that sees much on it. If it needs a record, make it in `e2e/support/school.ts`.

## Dates

`@wbssms/shared/calendar` is the only place that knows the Ethiopian calendar. The API and the web application both use it. Its tests are in `packages/shared/src/calendar.test.ts`.

- **A date is Gregorian text, `2026-10-27`**, in the database (`date`, and `date('birth_date')` in `tables.ts`), in contracts (`IsoDate`) and in the code. Compare such texts directly: `born <= today`. Do not turn them into a `Date`, which can move them by a day.
- **Today** is `clock.today()` in the API and `useDates().today` in the web application: the date in Addis Ababa by the server's clock. Between midnight and 03:00 there, UTC is still on yesterday. For the date of any other moment, use `dateInAddisAbaba(instant)`.
- **A day in a query on moments** begins at `startOfDay(date)`, which is 21:00 UTC on the day before. The time of day is `timeInAddisAbaba(instant)`.
- **Age** is `ageOn(birthDate, day)`, in completed years by Ethiopian birthday. PostgreSQL's `age()` counts Gregorian birthdays and is wrong around them. To filter by age in a query, compare birth dates: someone is at least 18 when `birth_date <= yearsBefore(today, 18)`, and at most 30 when `birth_date > yearsBefore(today, 31)`.
- **Some days or months later** is `daysAfter(day, n)` and `monthsAfter(day, n)`: the same day of an Ethiopian month, twelve of which make a year. Pagume does not count as a month. A period of three months ends on the day before, `daysAfter(monthsAfter(start, 3), -1)`.
- For anything else, such as the year in a Member Number, use `toEthiopian` and `toGregorian`.

### Dates that are not known exactly

A date that may be approximate is a `RecordedDate`: `{ date, precision }`, with the precision `day`, `month`, `year` or `age`. Use it in requests and responses, and store both parts:

```sql
birth_date date NOT NULL,
birth_date_precision text NOT NULL CHECK (birth_date_precision IN ('day', 'month', 'year', 'age')),
```

Everything but `day` is approximate; ask `isApproximate(recorded)`. `date` is then an estimate:

| Known              | Ethiopian                | Gregorian |
| ------------------ | ------------------------ | --------- |
| Month and year     | Day 15, or 3 Pagume      | Day 15    |
| Year only          | 1 Megabit                | 1 July    |
| Estimated age of N | N years and 182 days ago | The same  |

A **birth date** also goes through `recordBirth(recorded, today)` before it is stored or an age is calculated. It gives undefined for a birth in the future, which `ageOn` would not accept. For someone born this year, the estimate may be later than today: then it gives today, still approximate.

### Children

Someone counts as a child until they are certainly 18. With an approximate birth date, that is until the last birthday it leaves open: someone born in 2001 E.C. is a child until the end of 2019 E.C., although the estimate turns 18 half a year earlier. **`isMinor(birthDate, day)`** says so, and `turns18(birthDate)` gives the first and the last day on which they may turn 18. Use it for everything that protects children, never `ageOn(...) < 18`, ask it for each day anew, and do not store the answer. Someone without a birth date, who is on record only for another person, is taken for an adult.

In a query, the same rule is `minorsBornFrom(day)`, which `isMinorOn` in `completeness.ts` turns into a condition.

### Dates from elsewhere

To read a date from somewhere other than the date field, such as a spreadsheet, make an `EnteredDate`. `problemWith(entered)` says why it cannot be right (its text is at `calendar:errors.<problem>`), and `recordDate(entered, today)` turns it into a `RecordedDate`.

### On a page

```tsx
const { showDate, today } = useDates(); // apps/web/src/dates.ts
<td>{showDate(person.birthDate)}</td>; // 17 Tikimt 2019 E.C.  or  2000 E.C. (approximate)
```

For a moment, such as when something was recorded, `showMoment(entry.recordedAt)` gives the date and the time at the school.

`showDate` is the only way to show a date. It takes a date or a `RecordedDate`, and follows the user's calendar and language at once. Do not use `toLocaleDateString` or `Intl`, whose Ethiopian month names are not the school's. In the API, for example in a report, call `formatDate(value, calendar, t)`.

To ask for a date, use `<DateField>` from `ui/`. Add `approximate` where a month, a year or an estimated age will also do, as for a birth date.

```tsx
const field = useRef<DateFieldHandle>(null);
const [birthDate, setBirthDate] = useState<DateFieldValue>(person?.birthDate);

<DateField
  ref={field}
  label={t('people:birthDate')}
  approximate
  defaultValue={person?.birthDate}
  onChange={setBirthDate}
  error={isMissing && !birthDate ? t('people:birthDateMissing') : undefined}
/>;
```

The value is a `RecordedDate`, `undefined` while the field is empty, or `'invalid'` while it holds something that is not a date. Send neither of the last two: call `field.current?.focus()`, which also makes the field explain itself. A field for full dates gives the precision `day`; send its `date`. Say with `hint` what an empty field means, if that is allowed. A stored date stays exactly as it was until the user types, whichever calendar it is shown in. `apps/web/gallery/main.tsx` has a complete form.

In a browser test, find the field with `page.getByRole('group', { name: 'Birth date' })`, and in it `getByLabel('Day')`, `'Month'` (options such as `2 – Tikimt`), `'Year'`, `'Age in years'` and `'How much is known'`.

## Texts and translations

- Every text is in `packages/shared/locales/en/<area>.json` with the same key in `am/<area>.json`. One file per area; a new file is found by itself.
- Read it with `t('people:profile.title')`. Plurals: keys ending in `_one` and `_other`, and `t(key, { count })`.
- Amharic script may appear nowhere else, including tests and comments. Your Amharic is a draft for the fluent reviewer.
- The user's language and calendar are saved with their account and arrive in the session. `t` and `showDate` follow them by themselves.
- `test:web` checks that both languages have the same keys and placeholders, and that every key and error code named in the code exists. ESLint refuses text typed into a component.

## Screens

- `features/<feature>/feature.tsx` exports the routes and menu items of a feature; see `features/identity`. State who may open a page with `needs` or `needsInSection`. Menu groups and their order are in `app/feature.ts`. Offer what people open most on the home page too, with an entry in `shortcuts`; its texts are in `home.json`, and only those who may open the page see it.
- Wrap each page in `<Page title actions>`. Talk to the API with `request(schema, 'GET', '/path')` or `command(...)` from `api.ts` inside TanStack Query, and show errors with `<Failure error>`. When a session ends, the application goes to the sign-in page by itself. Whenever the signed-in user changes, `query-client.ts` forgets everything that was read. Keep what belongs to a user in queries or in the state of a page, not in a variable or in the browser's storage.
- A component with rules of its own can be shown and tested before any page uses it, in `apps/web/gallery/`: at `/gallery/` under `npm run dev`, and in browser tests as in `e2e/date-field.spec.ts`. The gallery is not part of the application that is shipped.
- A change that cannot reach the API fails at once and is not kept for later. If the user waits for the answer in front of someone, give `request` a time limit: `{ within: 8_000 }`.
- A page that needs the whole screen, such as the scanner, has `handle: { isFullScreen: true }` on its route. It gets no bar and no menu, so it must lead back itself.
- **What comes late must not push away what somebody is about to press**, or the click is lost. If two parts of a page ask for their own data, show the lower one only once the upper one has come or failed, or put the late one below. `e2e/slow-connection.spec.ts` presses with the mouse while an answer is still to come.
- `form.ts` reads a form whose inputs are named after the fields of a contract, and goes to the first one that is wrong.
- `<ButtonLink>` leads to another page and looks like a button. Say what has just been done with `<Notice>`. List things with `<Table>`. Give a table `stacked` if its rows can be read as cards on a phone; it needs no scrolling sideways then. Show names with their values in `<Facts>`, `framed` where they are not in a panel already. Put a short state into a `<Badge>`, lead back to a list with `<BackLink>`, and give a form its frame with `composes: panel` from `ui/panel.module.css`. Build new kinds of input on `<Field>`, which gives them their label and hint, and an error that screen readers announce. Warn with `<Warning>`. If something appears when a field is left, wrap it in `afterPress` from `ui/press.ts`: it would otherwise move the button that the user is pressing.
- Lead to the parts of a page with `<Tabs>`, and through a long list with `<Pages>`. In the API, `pageOf` and `PAGE_SIZE` in `platform/pages.ts` make the pages.
- Several boxes to tick go into `<Choices>`, and what can wait into `<Foldable>`. A page that is about some Sections only says so with `<OnlySections>` of the people feature.
- Look in `ui/` before making a component, and put a new one there when a second feature needs it. Each has a CSS module beside it.
- Take colours, spacing and type sizes from `styles/tokens.css`, never as literal values. Green carries the interface, gold only edges a green area, red means an error and nothing else, and amber marks a warning. Say the same with a sign and in words, because some people cannot tell these colours apart.
- Anything to tap is at least `var(--touch)` high. The one layout breakpoint is `48rem`. Only two wide parts beside each other, as on the page for duplicates, go below each other earlier.
