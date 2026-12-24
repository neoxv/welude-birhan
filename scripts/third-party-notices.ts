/**
 * Writes the licences of everything by others that the system gives to browsers: `npm run notices`.
 * The web application serves them at /third-party-notices.txt. A test fails while they are out of
 * date, and they hold no version numbers, so that most updates of a package leave them as they are.
 */
import { existsSync, globSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const repository = join(import.meta.dirname, '..');
/** Everything in this folder is copied into the built application. */
export const NOTICES = 'apps/web/public/third-party-notices.txt';

/** Only for the command line and for Node.js, so never part of the web application. */
const NOT_BUNDLED = ['yargs', 'pngjs', '@types/emscripten'];

/** What no npm package of ours brings a licence for. The texts are in the folder third-party. */
const compiledIn = [
  ['zxing-cpp', 'Finds and reads the QR codes. Compiled into zxing-wasm. Copyright ZXing authors.'],
  ['zueci', 'Reads the text of a QR code. Part of zxing-cpp.'],
  ['emscripten', 'Compiled zxing-cpp for browsers. Parts of it are in zxing-wasm.'],
  ['musl', 'The C library of Emscripten.'],
] as const;

interface LockedPackage {
  link?: boolean;
  resolved?: string;
  dependencies?: Record<string, string>;
}

/** The folders of the packages that this workspace needs, with those that they need in turn. */
function packagesOf(workspace: string): string[] {
  const lock = JSON.parse(read('package-lock.json')) as { packages: Record<string, LockedPackage> };
  const found = new Set<string>();
  const add = (needed: string, by: string): void => {
    if (NOT_BUNDLED.includes(needed)) return;
    // A package has its own copy of another one, or shares that of a folder further up.
    const place = foldersAbove(by)
      .map((folder) => join(folder, 'node_modules', needed))
      .find((path) => lock.packages[path]);
    if (!place) throw new Error(`${needed}, which ${by} needs, is not in package-lock.json`);
    if (found.has(place)) return;
    found.add(place);
    addNeedsOf(lock.packages[place]!.link ? lock.packages[place]!.resolved! : place);
  };
  const addNeedsOf = (place: string) => {
    for (const name of Object.keys(lock.packages[place]!.dependencies ?? {})) add(name, place);
  };
  addNeedsOf(workspace);
  return [...found].filter((place) => !lock.packages[place]!.link);
}

function foldersAbove(place: string): string[] {
  const parts = place.split('/');
  return parts.map((_, index) => parts.slice(0, parts.length - index).join('/')).concat('');
}

export function thirdPartyNotices(): string {
  const parts = [
    ...packagesOf('apps/web').map((place) => ({
      name: place.split('node_modules/').at(-1)!,
      texts: licencesIn(place),
    })),
    ...compiledIn.map(([name, about]) => ({
      name,
      texts: [about, read(`third-party/${name}.txt`)],
    })),
    // The API serves this at /api/docs.
    { name: 'swagger-ui-dist', texts: licencesIn('node_modules/swagger-ui-dist') },
  ].sort((a, b) => (a.name < b.name ? -1 : 1));
  const line = '='.repeat(80);
  return [
    'Welude Birhan uses the work of others. These are their licences.\n',
    ...parts.map(({ name, texts }) =>
      [line, name, line, '', ...texts.map((text) => `${text.trim()}\n`)].join('\n'),
    ),
  ].join('\n');
}

function licencesIn(place: string): string[] {
  const files = globSync('*', { cwd: join(repository, place) })
    .filter((name) => /^(licen[cs]e|notice|copying)|bundle\.js\.licen[cs]e/i.test(name))
    .sort();
  if (files.length === 0) throw new Error(`${place} has no licence. Look for it, and add it`);
  return files.map((name) => read(join(place, name)));
}

function read(path: string): string {
  return readFileSync(join(repository, path), 'utf8').replaceAll('\r\n', '\n');
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const [text, path] = [thirdPartyNotices(), join(repository, NOTICES)];
  const isNew = !existsSync(path) || readFileSync(path, 'utf8') !== text;
  if (isNew) writeFileSync(path, text);
  console.log(isNew ? `${NOTICES} is written` : `${NOTICES} is up to date`);
}
