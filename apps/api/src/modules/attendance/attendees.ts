import { Inject, Injectable } from '@nestjs/common';
import type { Access } from '@wbssms/shared/access';
import type {
  Attendee,
  FoundPeople,
  Program,
  Session,
  SessionDetails,
  SessionPeople,
} from '@wbssms/shared/attendance';
import { dateInAddisAbaba, type IsoDate } from '@wbssms/shared/calendar';
import { People, type PersonOnDay } from '../people/index.ts';
import { type MemberOnDay, Members } from './members.ts';
import { Records } from './records.ts';

const SEARCH_LIMIT = 20;

/**
 * The Roster rule: whether someone in one of the Program's Sections is expected at its Sessions, and
 * so Absent if they do not come. Learners have no Membership. Special Regular Members may not attend
 * regular programs and Honorary Members need not, but both can be checked in if they come.
 */
const isExpected = (member: MemberOnDay | undefined): boolean =>
  !member ||
  (member.status !== 'terminated' && !['special_regular', 'honorary'].includes(member.category));

/** The day of a Session at the school, which decides who belonged to which Section. */
export const dayOf = ({ startsAt }: Pick<Session, 'startsAt'>): IsoDate =>
  dateInAddisAbaba(new Date(startsAt));

/** Who is expected at a Session, who came, and who can be checked in. */
@Injectable()
export class Attendees {
  constructor(
    @Inject(People) private readonly people: People,
    @Inject(Members) private readonly members: Members,
    @Inject(Records) private readonly records: Records,
  ) {}

  /** The people expected at a Program on a day. Null for an open Program, which has no Roster. */
  async roster({ sectionIds }: Program, day: IsoDate): Promise<Attendee[] | null> {
    if (!sectionIds) return null;
    const people = await this.people.inSections(sectionIds, day);
    const members = await this.members.on(idsOf(people), day);
    return people
      .filter(({ id }) => isExpected(members.get(id)))
      .map((person) => attendee(person, members));
  }

  /** The Session, with how many on its Roster have not come. */
  async details(session: Session): Promise<SessionDetails> {
    const roster = await this.roster(session.program, dayOf(session));
    const records = await this.records.of(session.id);
    return {
      ...session,
      missing: roster && roster.filter(({ id }) => !records.has(id)).length,
    };
  }

  /**
   * The Roster with what is recorded about each, and whoever else came. Someone who may only run the
   * Session sees names while it is open, and not before or after.
   */
  async at(session: Session, access: Access): Promise<SessionPeople> {
    const day = dayOf(session);
    const roster = (await this.roster(session.program, day)) ?? [];
    const records = await this.records.of(session.id);
    const expected = new Set(idsOf(roster));
    const others = await this.byIds(
      [...records.keys()].filter((id) => !expected.has(id)),
      day,
    );
    const mayName = (person: Attendee) =>
      access.may('basic_details.view', person) ||
      (session.state === 'open' && access.may('sessions.run', person));
    const everyone = [...roster, ...others.values()];
    const visible = everyone.filter(mayName);
    return {
      items: visible.map((person) => ({
        person,
        isExpected: expected.has(person.id),
        record: records.get(person.id) ?? null,
      })),
      withheld: everyone.length - visible.length,
    };
  }

  /** The people with this name whom the user may check in to the Session. */
  async search(name: string, session: Session, access: Access): Promise<FoundPeople> {
    const day = dayOf(session);
    const found = await this.people.withName(name, {
      day,
      sections: access.sections('sessions.run'),
      limit: SEARCH_LIMIT + 1,
    });
    const members = await this.members.on(idsOf(found), day);
    return {
      items: found.slice(0, SEARCH_LIMIT).map((person) => attendee(person, members)),
      hasMore: found.length > SEARCH_LIMIT,
    };
  }

  /** These people by id, as they were on that day, ordered by name. */
  async byIds(ids: readonly string[], day: IsoDate): Promise<Map<string, Attendee>> {
    const people = [...(await this.people.byIds(ids, day)).values()];
    const members = await this.members.on(ids, day);
    return new Map(people.map((person) => [person.id, attendee(person, members)]));
  }
}

const idsOf = (people: readonly { id: string }[]) => people.map(({ id }) => id);

const attendee = (
  { id, givenName, fatherName, grandfatherName, sectionId }: PersonOnDay,
  members: Map<string, MemberOnDay>,
): Attendee => ({
  ...{ id, givenName, fatherName, grandfatherName, sectionId },
  memberNumber: members.get(id)?.memberNumber ?? null,
});
