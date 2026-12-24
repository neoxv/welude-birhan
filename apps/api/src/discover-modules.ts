import { readdir } from 'node:fs/promises';
import type { Type } from '@nestjs/common';

/**
 * Loads every folder in `modules/`, so that adding a module never means editing a shared list.
 * A module's Nest module is the default export of its `index`.
 */
export async function discoverModules(): Promise<Type[]> {
  const directory = new URL('./modules/', import.meta.url);
  const index = import.meta.url.endsWith('.ts') ? 'index.ts' : 'index.js';
  const names = (await readdir(directory, { withFileTypes: true }))
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .sort();
  return Promise.all(
    names.map(async (name) => {
      const { default: module } = (await import(new URL(`${name}/${index}`, directory).href)) as {
        default?: Type;
      };
      if (!module)
        throw new Error(`modules/${name}/index.ts must export its Nest module as default`);
      return module;
    }),
  );
}
