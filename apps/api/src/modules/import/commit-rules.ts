import { Inject, Injectable } from '@nestjs/common';
import type { ImportColumn, ImportProblem } from '@wbssms/shared/import';
import { Clock } from '../../platform/clock.ts';
import { LinkedPeople } from '../identity/index.ts';
import { checkExistingMember, neededDecision } from '../membership/index.ts';
import { MassRegistration } from '../people/index.ts';
import { Lists, Sections } from '../settings/index.ts';
import type { Rules } from './commit-plan.ts';
import { columnOf, columnOfMember } from './row-checks.ts';

/**
 * The rules of the register for rows that were checked before, perhaps on another day. They judge
 * what was understood then, not the cells, or an estimated age would count from another day.
 */
@Injectable()
export class CommitRules {
  constructor(
    @Inject(Clock) private readonly clock: Clock,
    @Inject(Lists) private readonly lists: Lists,
    @Inject(Sections) private readonly sections: Sections,
    @Inject(MassRegistration) private readonly registration: MassRegistration,
    @Inject(LinkedPeople) private readonly linkedPeople: LinkedPeople,
  ) {}

  /** `userId` is who commits. */
  async prepare(userId: string): Promise<Rules> {
    const own = await this.linkedPeople.everyPersonOf(userId);
    const today = this.clock.today();
    const check = await this.registration.prepare();
    const lists = await this.lists.all();
    const offered = new Set(
      Object.values(lists)
        .flatMap((items) => items.filter(({ retired }) => !retired))
        .map(({ id }) => id),
    );
    const sections = new Set((await this.sections.on(today)).map(({ id }) => id));
    const notOffered = (column: ImportColumn, id: string | null | undefined, from = offered) =>
      id && !from.has(id) ? [{ column, code: 'import.not_in_list' }] : [];

    return {
      isOwn: (personId) => own.has(personId),
      newcomer: (person, guardian, onRecord) => {
        const checked = check(person, guardian, onRecord);
        const { sectionId, work, family } = person;
        const problems: ImportProblem[] = [
          ...checked.objections.map(({ path, code }) => ({ column: columnOf[path] ?? null, code })),
          ...notOffered('section', sectionId, sections),
          ...notOffered('guardianRelationship', family.guardian?.relationshipId),
          ...notOffered('educationLevel', work.educationLevelId),
          ...notOffered('occupation', work.occupationId),
          ...notOffered('employment', work.employmentId),
          ...work.skillIds.flatMap((id) => notOffered('skills', id)),
        ];
        return { checked, problems };
      },
      member: (typed, person) => {
        const { member, objections } = checkExistingMember(typed, person, today);
        return {
          member,
          problems: [
            ...objections.map(({ field, code }) => ({
              column: columnOfMember[field] ?? (field as ImportColumn),
              code,
            })),
            ...notOffered('terminationReason', typed.terminationReason?.id),
          ],
        };
      },
      learner: (member, birthDate) =>
        // Once someone is registered, only the HR Head records decisions about them.
        neededDecision(member, birthDate, today)
          ? [{ column: 'status', code: 'import.needs_decision' }]
          : [],
    };
  }
}
