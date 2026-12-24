import { Inject, Injectable } from '@nestjs/common';
import type { Access } from '@wbssms/shared/access';
import type {
  FoundPeople,
  Program,
  Session,
  SessionDetails,
  SessionPeople,
} from '@wbssms/shared/attendance';
import { dateInAddisAbaba, type IsoDate } from '@wbssms/shared/calendar';
import { Clock } from '../../platform/clock.ts';
import { AuditTrail } from '../audit/index.ts';
import { People, type PersonOnDay } from '../people/index.ts';
import { windowOf } from './attendance-window.ts';
import { Records } from './records.ts';

const SEARCH_LIMIT = 20;

/**
 * The Roster rule: whether someone in one of the Program's Sections is expected at its Sessions, and
 * so Absent if they do not come. Special Regular Members may not attend regular programs and Honorary
 * Members need not, but both can be checked in if they come. Learners have no Category or Status.
 */
const isExpected = ({ category, status }: PersonOnDay): boolean =>
  status !== 'terminated' && category !== 'special_regular' && category !== 'honorary';

/** The day of a Session at the school, which decides in what Section and standing everyone was. */
export const dayOf = ({ startsAt }: Pick<Session, 'startsAt'>): IsoDate =>
  dateInAddisAbaba(new Date(startsAt));

/** Who is expected at a Session, who came, and who can be checked in. */
@Injectable()
export class Attendees {
  constructor(
    @Inject(Clock) private readonly clock: Clock,
    @Inject(AuditTrail) private readonly audit: AuditTrail,
    @Inject(People) private readonly people: People,
    @Inject(Records) private readonly records: Records,
  ) {}

  /** The people expected at a Program on a day. Null for an open Program, which has no Roster. */
  async roster({ sectionIds }: Program, day: IsoDate): Promise<PersonOnDay[] | null> {
    if (!sectionIds) return null;
    return (await this.people.inSections(sectionIds, day)).filter(isExpected);
  }

  /** The Session, with when attendance can be taken and how many on its Roster have not come. */
  async details(session: Session, access: Access): Promise<SessionDetails> {
    const roster = await this.roster(session.program, this.#rosterDay(session, access));
    const records = await this.records.of(session.id);
    return {
      ...session,
      attendance: windowOf(session, this.clock.now()),
      missing: roster && roster.filter(({ id }) => !records.has(id)).length,
    };
  }

  /**
   * The Roster with what is recorded about each, and whoever else came. Someone who may only run the
   * Session sees names while it is open and attendance can be taken, and not before or after.
   */
  async at(session: Session, access: Access): Promise<SessionPeople> {
    const day = this.#rosterDay(session, access);
    const roster = (await this.roster(session.program, day)) ?? [];
    const records = await this.records.of(session.id);
    const expected = new Set(roster.map(({ id }) => id));
    const others = await this.people.byIds(
      [...records.keys()].filter((id) => !expected.has(id)),
      day,
    );
    const isTaking =
      session.state === 'open' && windowOf(session, this.clock.now()).timing === 'during';
    const mayName = (person: PersonOnDay) =>
      access.may('basic_details.view', person) || (isTaking && access.may('sessions.run', person));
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

  /**
   * The people with this name whom the user may check in to the Session. The log keeps that they
   * searched and how many they were shown, but not the name.
   */
  async search(name: string, session: Session, access: Access): Promise<FoundPeople> {
    const found = await this.people.withName(name, {
      day: dayOf(session),
      sections: access.sections('sessions.run'),
      limit: SEARCH_LIMIT + 1,
    });
    const items = found.slice(0, SEARCH_LIMIT);
    await this.audit.recordEvent({
      action: 'attendance.people_searched',
      recordType: 'attendance.session',
      recordId: session.id,
      details: { results: items.length },
    });
    return { items, hasMore: found.length > SEARCH_LIMIT };
  }

  /**
   * The day whose Sections and standing the Roster shows. That is the Session's, but until it comes,
   * only HR Officers of the whole school may see on it what is planned for someone.
   */
  #rosterDay(session: Session, access: Access): IsoDate {
    const [day, today] = [dayOf(session), this.clock.today()];
    return day > today && !access.may('decision_details.view') ? today : day;
  }
}
