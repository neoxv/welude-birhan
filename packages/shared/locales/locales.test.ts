import { execFileSync } from 'node:child_process';
import { globSync, readFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { describe, expect, test } from 'vitest';
import { Role } from '../src/identity.ts';

const repository = join(import.meta.dirname, '../../..');
const languages = ['en', 'am'] as const;
const namespaces = globSync('en/*.json', { cwd: import.meta.dirname }).map((file) =>
  basename(file, '.json'),
);

/** `{ "a": { "b": "text" } }` becomes `a.b` → `text`. */
function textsOf(language: string, namespace: string): Map<string, string> {
  const texts = new Map<string, string>();
  const collect = (value: unknown, path: string[]): void => {
    if (typeof value === 'string') texts.set(path.join('.'), value);
    else {
      for (const [key, child] of Object.entries(value as object)) collect(child, [...path, key]);
    }
  };
  const file = join(import.meta.dirname, language, `${namespace}.json`);
  collect(JSON.parse(readFileSync(file, 'utf8')), []);
  return texts;
}

const placeholders = (text = '') => (text.match(/{{.*?}}/g) ?? []).sort();

test('every English file has an Amharic file beside it, and the other way round', () => {
  const files = languages.map((language) =>
    globSync('*.json', { cwd: join(import.meta.dirname, language) }).sort(),
  );

  expect(files[1]).toEqual(files[0]);
});

describe.each(namespaces)('%s.json', (namespace) => {
  const english = textsOf('en', namespace);
  const amharic = textsOf('am', namespace);

  test('has the same texts in both languages', () => {
    expect([...amharic.keys()].sort()).toEqual([...english.keys()].sort());
  });

  test('has no empty text, and the same placeholders in both languages', () => {
    for (const [key, text] of english) {
      expect(text.trim(), key).not.toBe('');
      expect(amharic.get(key)?.trim(), key).not.toBe('');
      expect(placeholders(amharic.get(key)), key).toEqual(placeholders(text));
    }
  });

  test('keeps Amharic script to the Amharic file, and uses it there', () => {
    for (const [key, text] of english) {
      expect(text, key).not.toMatch(/\p{Script=Ethiopic}/u);
      const words = amharic.get(key)?.replace(/\$t\(.*?\)|{{.*?}}/g, '') ?? '';
      if (/\p{L}/u.test(words)) expect(words, key).toMatch(/\p{Script=Ethiopic}/u);
    }
  });
});

test('every text that shows a value from the audit log points at texts that exist', () => {
  for (const namespace of namespaces) {
    for (const [key, text] of textsOf('en', namespace)) {
      if (!key.startsWith('values.')) continue;
      const [, area = '', group] = /^\$t\((\w+):([\w.]+)\.{{value}}\)$/.exec(text) ?? [];
      expect(namespaces, `${namespace}:${key}`).toContain(area);
      const names = [...textsOf('en', area).keys()];
      expect(
        names.some((name) => name.startsWith(`${group}.`)),
        text,
      ).toBe(true);
    }
  }
});

test('every text and error code that the code names exists', () => {
  const known = new Set(
    namespaces.flatMap((namespace) =>
      // Plurals are written `rows_one` and `rows_other`, and asked for as `rows`.
      [...textsOf('en', namespace).keys()].flatMap((key) => [
        `${namespace}:${key}`,
        `${namespace}:${key.replace(/_(one|other)$/, '')}`,
      ]),
    ),
  );
  const web = globSync('apps/web/src/**/*.{ts,tsx}', { cwd: repository });
  const api = globSync('apps/api/src/**/*.ts', { cwd: repository });
  const read = (file: string) => readFileSync(join(repository, file), 'utf8');

  const named = [
    ...[...web, ...api].flatMap((file) =>
      [...read(file).matchAll(new RegExp(`'((?:${namespaces.join('|')}):\\w[\\w.]*)'`, 'g'))].map(
        ([, key]) => ({ file, key }),
      ),
    ),
    ...[...web, ...api].flatMap((file) =>
      [
        ...read(file).matchAll(/(?:new ApiError\(\s*[\w.]+,|new ApiFailure\()\s*'(\w+)\.(\w+)'/g),
      ].map(([, area, reason]) => ({ file, key: `${area}:errors.${reason}` })),
    ),
    // Whatever is written to the audit log can be read there in both languages.
    ...api.flatMap((file) =>
      [...read(file).matchAll(/\b(action|recordType): ([^;{}]*?),\n/g)].flatMap(
        ([, kind, value = '']) =>
          [...value.matchAll(/'(\w+)\.(\w+)'/g)].map(([, area, name]) => ({
            file,
            key: `${area}:${kind === 'action' ? 'audit' : 'records'}.${name}`,
          })),
      ),
    ),
    ...Role.options.flatMap((role) =>
      ['roles', 'roleDescriptions'].map((texts) => ({
        file: 'packages/shared/src/identity.ts',
        key: `identity:${texts}.${role}`,
      })),
    ),
  ];

  expect(named.length).toBeGreaterThan(0);
  expect(named.filter(({ key = '' }) => !known.has(key))).toEqual([]);
});

test('Amharic appears nowhere but in the translation files', () => {
  // The spec and the glossary quote the school's own words; they are not part of the system.
  const files = execFileSync('git', ['ls-files', '-co', '--exclude-standard'], {
    cwd: repository,
    encoding: 'utf8',
  })
    .trim()
    .split('\n')
    .filter((file) => /\.(ts|tsx|js|json|css|html|sql|ya?ml|md)$|Dockerfile|Caddyfile/.test(file))
    .filter((file) => !/^(docs\/|GLOSSARY\.md|packages\/shared\/locales\/am\/)/.test(file))
    .filter((file) => globSync(file, { cwd: repository }).length > 0);

  const offenders = files.filter((file) =>
    /\p{Script=Ethiopic}/u.test(readFileSync(join(repository, file), 'utf8')),
  );
  expect(offenders).toEqual([]);
});
