import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test } from 'vitest';
import { NOTICES, thirdPartyNotices } from './third-party-notices.ts';

const repository = join(import.meta.dirname, '..');
const read = (path: string) => readFileSync(join(repository, path), 'utf8');

test('the notices that are served are up to date. If not, run `npm run notices`', () => {
  expect(read(NOTICES)).toBe(thirdPartyNotices());
});

test('they have the licence of whatever browsers are given', () => {
  const notices = read(NOTICES);

  // The decoder of the scanner, and what is compiled into it.
  expect(notices).toContain(read('node_modules/zxing-wasm/LICENSE').trim());
  expect(notices).toMatch(/zxing-cpp[^]*Apache License\s+Version 2.0, January 2004/);
  expect(notices).toContain('Copyright (C) 2022 gitlost');
  // The fonts, the libraries of the web application, and the page that describes the API.
  for (const name of [
    '@fontsource-variable/noto-sans',
    '@fontsource-variable/noto-serif-ethiopic',
    'react-dom',
    'scheduler',
    'dijkstrajs',
    'swagger-ui-dist',
  ]) {
    expect(notices).toContain(`\n${name}\n`);
  }
  expect(notices).toContain('SIL OPEN FONT LICENSE');
});
