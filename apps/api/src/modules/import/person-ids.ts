import type { PersonIds } from '../../platform/person-ids.ts';

export const personIds: PersonIds = {
  'row.person_id': 'moves',
  'row.guardian_id': 'moves',
  // Whom a row resembled when the file was checked. See `aboutPresent`.
  'possible_duplicate.person_id': 'stays',
  // Within the row: a guardian on record, for example.
  'row.record': 'stays',
};
