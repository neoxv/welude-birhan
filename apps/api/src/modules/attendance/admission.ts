import { HttpStatus, Inject, Injectable } from '@nestjs/common';
import type { Access, Permission } from '@wbssms/shared/access';
import type { Session } from '@wbssms/shared/attendance';
import { requireAccess } from '../../platform/access.ts';
import { ApiError } from '../../platform/api-error.ts';
import { People, type PersonOnDay } from '../people/index.ts';
import { dayOf } from './attendees.ts';

/** Whether someone is in the register for themselves, and not only as the relative of another. */
const isRegistered = ({ isLearner, memberNumber }: PersonOnDay): boolean =>
  isLearner || memberNumber !== null;

const refusals = {
  not_registered: () =>
    new ApiError(
      HttpStatus.CONFLICT,
      'attendance.not_registered',
      'This person is neither a Learner nor a Member',
    ),
  learner_has_left: () =>
    new ApiError(
      HttpStatus.CONFLICT,
      'attendance.learner_has_left',
      'On the day of the Session, this Learner had left the school or died',
    ),
  member_terminated: () =>
    new ApiError(
      HttpStatus.CONFLICT,
      'attendance.member_terminated',
      'The Membership was terminated on the day of the Session',
    ),
};

/** Who can be recorded as having come to a Session. */
@Injectable()
export class Admission {
  constructor(@Inject(People) private readonly people: People) {}

  /**
   * The person as they were on the day of the Session, if the user has the permission for them. An id
   * of a record that was joined with another one leads to that one: go on with the id given here.
   */
  async requirePerson(
    askedFor: string,
    session: Session,
    access: Access,
    permission: Permission,
  ): Promise<PersonOnDay> {
    const personId = await this.people.presentId(askedFor);
    const person = (await this.people.byIds([personId], dayOf(session))).get(personId);
    // Someone limited to a Section must not learn who else exists, as in `people.requireFor`.
    requireAccess(access, permission, {
      sectionId: person?.sectionId ?? null,
      ...(person && { personId }),
    });
    if (!person) {
      throw new ApiError(
        HttpStatus.NOT_FOUND,
        'people.person_not_found',
        'There is no such person',
      );
    }
    return person;
  }

  /** Refuses whoever is not in the register for themselves, or has left the school. */
  async requireAdmitted(person: PersonOnDay): Promise<void> {
    const objection = await this.objectionTo(person);
    if (objection) throw refusals[objection]();
  }

  /** Why someone cannot be recorded as having come, if there is a reason. */
  async objectionTo(person: PersonOnDay): Promise<keyof typeof refusals | undefined> {
    if (person.isFormerLearner) return 'learner_has_left';
    if (!isRegistered(person) && !(await this.#isRegisteredToday(person.id))) {
      return 'not_registered';
    }
    return person.status === 'terminated' ? 'member_terminated' : undefined;
  }

  /** For someone who was registered after midnight, during a Session that began the day before. */
  async #isRegisteredToday(personId: string): Promise<boolean> {
    const today = (await this.people.byIds([personId])).get(personId);
    return today !== undefined && isRegistered(today);
  }
}
