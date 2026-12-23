/** Creates an empty migration with the present time (UTC) in its name: npm run migration:new -- people add_phone */
import { mkdirSync, writeFileSync } from 'node:fs';

const [module = '', name = ''] = process.argv.slice(2);
if (!/^[a-z]+$/.test(module) || !/^[a-z0-9_]+$/.test(name)) {
  console.error('Usage: npm run migration:new -- <module> <what_it_does>');
  process.exit(1);
}
const time = new Date().toISOString().replace(/\D/g, '').slice(0, 12);
const directory = `apps/api/migrations/${module}`;
const file = `${directory}/${time}_${name}.sql`;
mkdirSync(directory, { recursive: true });
writeFileSync(file, '', { flag: 'wx' });
console.log(file);
