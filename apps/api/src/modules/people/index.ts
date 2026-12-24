/** The public interface of the people module: everything other modules may use. */
export { PeopleModule as default } from './people.module.ts';
export { People, type PersonOnDay } from './people.ts';
export { PeopleByAge } from './people-by-age.ts';
export { NewcomerChecks } from './newcomer-checks.ts';
export { PeopleFinder } from './people-finder.ts';
export { PeopleMerge } from './people-merge.ts';
export { PersonalViews } from './personal-views.ts';
export { Newcomers } from './newcomers.ts';
export { Standings } from './standings.ts';
export { Registration } from './registration.ts';
export { SectionMoves } from './section-moves.ts';
export { Duplicates } from './duplicates.ts';
export type { KnownPeople, Match, Someone } from './known-people.ts';
export { beginningsOf, soundAlike, soundKey } from './sounds.ts';
export { personIds } from './person-ids.ts';
