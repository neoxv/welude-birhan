import { startPostgres } from './postgres.ts';

export default async function setup() {
  const postgres = await startPostgres();
  return postgres.stop;
}
