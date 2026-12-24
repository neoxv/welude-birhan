import type { PersonIds } from '../../platform/person-ids.ts';

export const personIds: PersonIds = {
  'person_record.merged_into': 'moves',
  'merge.kept_id': 'stays',
  'merge.merged_id': 'stays',
  'section_period.person_id': 'moves',
  'departure.person_id': 'moves',
  // Except what was said between the two records themselves.
  'family_tie.person_id': 'moves',
  'family_tie.relative_id': 'moves',
  'consent.person_id': 'moves',
  'consent.given_by': 'moves',
  // Except the decision about the two themselves, and one that the kept record has already.
  'not_duplicate.person_id': 'moves',
  'not_duplicate.other_id': 'moves',
  'detail_change.person_id': 'moves',
  // They are encrypted for this one person. What they say is added to those of the kept record.
  'spiritual_details.person_id': 'stays',
  'spiritual_change.person_id': 'moves',
};
