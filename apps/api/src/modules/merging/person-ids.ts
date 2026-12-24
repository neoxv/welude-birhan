import type { PersonIds } from '../../platform/person-ids.ts';
import { personIds as attendance } from '../attendance/index.ts';
import { personIds as audit } from '../audit/index.ts';
import { personIds as cards } from '../cards/index.ts';
import { personIds as identity } from '../identity/index.ts';
import { personIds as importing } from '../import/index.ts';
import { personIds as membership } from '../membership/index.ts';
import { personIds as people } from '../people/index.ts';

const merging: PersonIds = {
  // They say about which two records something was said.
  'hr_head_answer.one_id': 'stays',
  'hr_head_answer.other_id': 'stays',
  'hr_head_answer.right_id': 'stays',
  'hr_head_request.one_id': 'stays',
  'hr_head_request.other_id': 'stays',
};

const byModule = {
  attendance,
  audit,
  cards,
  identity,
  import: importing,
  membership,
  merging,
  people,
};

/** What a merge does with every column that holds the id of a Person, as `module.table.column`. */
export const personIds: PersonIds = Object.fromEntries(
  Object.entries(byModule).flatMap(([module, columns]) =>
    Object.entries(columns).map(([column, after]) => [`${module}.${column}`, after]),
  ),
);
