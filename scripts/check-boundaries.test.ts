import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { afterEach, beforeEach, expect, test } from 'vitest';

let repository: string;

/** A small repository with two well-behaved modules, for each test to break in one way. */
beforeEach(() => {
  repository = mkdtempSync(join(tmpdir(), 'boundaries-'));
  write('tsconfig.base.json', '{}');
  write('apps/api/src/modules/people/index.ts', `export { People } from './people.ts';`);
  write('apps/api/src/modules/people/people.ts', `import './tables.ts'; export class People {}`);
  write(
    'apps/api/src/modules/people/tables.ts',
    `import { pgSchema } from 'drizzle-orm/pg-core';
     export const person = pgSchema('people').table('person', {});`,
  );
  write('apps/api/migrations/people/202701010900_person.sql', 'CREATE TABLE people.person ();');
  write('apps/api/src/modules/cards/index.ts', `export { Cards } from './cards.ts';`);
  write(
    'apps/api/src/modules/cards/cards.ts',
    `import { People } from '../people/index.ts'; export class Cards { people = People; }`,
  );
});

afterEach(() => rmSync(repository, { recursive: true }));

function write(path: string, content: string): void {
  mkdirSync(dirname(join(repository, path)), { recursive: true });
  writeFileSync(join(repository, path), content);
}

function check(): { passed: boolean; output: string } {
  const root = resolve(import.meta.dirname, '..');
  const run = (script: string, args: string[]) =>
    spawnSync(process.execPath, [join(root, script), ...args], {
      cwd: repository,
      encoding: 'utf8',
    });
  const results = [
    run('node_modules/dependency-cruiser/bin/dependency-cruiser.mjs', [
      ...['--config', join(root, '.dependency-cruiser.js'), 'apps/api/src'],
    ]),
    run('scripts/check-table-ownership.ts', ['apps/api']),
  ];
  return {
    passed: results.every(({ status }) => status === 0),
    output: results.map(({ stdout, stderr }) => stdout + stderr).join('\n'),
  };
}

test('using another module through its public interface is allowed', () => {
  const { passed, output } = check();

  expect(output).toContain('no dependency violations found');
  expect(passed).toBe(true);
});

const violations = {
  "importing another module's internals": {
    file: 'apps/api/src/modules/cards/cards.ts',
    content: `import { person } from '../people/tables.ts'; export const Cards = person;`,
    reason: 'only-through-the-public-interface',
  },
  'publishing a table to other modules': {
    file: 'apps/api/src/modules/people/index.ts',
    content: `export { person as People } from './tables.ts';`,
    reason: 'tables-stay-private',
  },
  'two modules that need each other': {
    file: 'apps/api/src/modules/people/people.ts',
    content: `import { Cards } from '../cards/index.ts'; export const People = () => Cards;`,
    reason: 'no-circles-between-modules',
  },
  "defining another module's table": {
    file: 'apps/api/src/modules/cards/tables.ts',
    content: `import { pgSchema } from 'drizzle-orm/pg-core'; export const p = pgSchema('people');`,
    reason: "outside the module's own schema",
  },
  "handwritten SQL on another module's table": {
    file: 'apps/api/src/modules/cards/report.ts',
    content: 'export const q = (id: string) => `SELECT * FROM people.person WHERE id = ${id}`;',
    reason: 'uses people.person, which belongs to people',
  },
  "a migration that refers to another module's table": {
    file: 'apps/api/migrations/cards/202701010901_card.sql',
    content: 'CREATE TABLE cards.card (person_id uuid REFERENCES people.person);',
    reason: 'uses people.person, which belongs to people',
  },
};

for (const [name, { file, content, reason }] of Object.entries(violations)) {
  test(`${name} fails the check`, () => {
    write(file, content);

    const { passed, output } = check();

    expect(output).toContain(reason);
    expect(passed).toBe(false);
  });
}
