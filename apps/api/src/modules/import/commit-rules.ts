import { Inject, Injectable } from '@nestjs/common';
import type { ImportColumn, ImportProblem } from '@wbssms/shared/import';
import { Clock } from '../../platform/clock.ts';
import { checkExistingMember, type ExistingMember } from '../membership/index.ts';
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
  ) {}

  async prepare(): Promise<Rules> {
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
      learner: (member) =>
        isUpToForms(member) ? [] : [{ column: 'status', code: 'import.needs_decision' }],
    };
  }
}

/**
 * Whether the standing follows from Forms, which a Records Officer may file. Once someone is
 * registered, anything else about their standing is for the HR Head to record.
 */
const isUpToForms = ({ category, status, statusDecision }: ExistingMember): boolean =>
  category !== 'special_regular' &&
  (status === 'active' || (status === 'probation' && statusDecision === null));
