import { Inject, Injectable } from '@nestjs/common';
import type { Access, Permission } from '@wbssms/shared/access';
import {
  type Correction,
  type FoundPeople,
  type NotHere,
  type Program,
  type Session,
  type SessionDetails,
  type SessionPeople,
  hasCome,
} from '@wbssms/shared/attendance';
import { dateInAddisAbaba, type IsoDate } from '@wbssms/shared/calendar';
import { Clock } from '../../platform/clock.ts';
import { AuditTrail } from '../audit/index.ts';
import { LinkedPeople } from '../identity/index.ts';
import { People, type PersonOnDay } from '../people/index.ts';
import { coversProgram } from './programs.ts';
import { attendanceRecordFrom, type KeptRecord, Records } from './records.ts';
import type { FoundSession } from './sessions.ts';

const SEARCH_LIMIT = 20;

/**
 * The Roster rule: whether someone in one of the Program's Sections is expected at its Sessions, and
 * so Absent if they do not come. Special Regular Members may not attend regular programs and Honorary
 * Members need not, but both can be checked in if they come. Learners have no Category or Status, but may have
 * left.
 */
const isExpected = ({ isFormerLearner, category, status }: PersonOnDay): boolean =>
  !isFormerLearner &&
  status !== 'terminated' &&
  category !== 'special_regular' &&
  category !== 'honorary';

/**
 * What someone is who did not come to a Session, as they were on its day. Null for whoever is not on
 * the Roster, which at an open Program is everyone.
 */
export function ifMissing(
  person: PersonOnDay,
  { sectionIds }: Pick<Program, 'sectionIds'>,
): NotHere | null {
  const isInSection = person.sectionId !== null && sectionIds?.includes(person.sectionId);
  if (!isInSection || !isExpected(person)) return null;
  return person.status === 'on_leave' ? 'excused' : 'absent';
}

/** Someone who is expected at a Session or on record there. */
interface PersonAt {
  person: PersonOnDay;
  isExpected: boolean;
  record: KeptRecord | undefined;
  /** Of a closed Session. */
  corrections?: Correction[];
}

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
    @Inject(LinkedPeople) private readonly linkedPeople: LinkedPeople,
  ) {}

  /** The Session, with how many on its Roster have no record, or how it closed. */
  async details(found: FoundSession, access: Access): Promise<SessionDetails> {
    const mayCorrect = coversProgram(access, 'attendance.correct', found.program);
    const session = {
      ...found,
      enteredLater: found.enteredLater && {
        ...found.enteredLater,
        reason: mayCorrect ? found.enteredLater.reason : null,
      },
    };
    if (!session.closing) {
      const missing = (await this.everyoneAt(session, this.#rosterDay(session, access))).filter(
        ({ isExpected, record }) => isExpected && !record,
      );
      return {
        ...session,
        missing: session.program.sectionIds && missing.length,
        closing: null,
      };
    }
    const notHere = await this.#notHere(found, access);
    return {
      ...session,
      missing: session.program.sectionIds && 0,
      closing: {
        ...session.closing,
        didNotCome: notHere.length,
        // Who is On Leave is not for operators, and with few people a number is enough to tell.
        excused: coversProgram(access, 'basic_details.view', session.program)
          ? notHere.filter(({ status }) => status === 'excused').length
          : null,
      },
    };
  }

  /**
   * The records of those who did not come to a closed Session. Someone who may see only a Section
   * gets those of whom `at` tells them, so that no difference points to a person who has moved since.
   */
  async #notHere(session: FoundSession, access: Access): Promise<KeptRecord[]> {
    const records = await this.records.of(session.id);
    const notHere = [...records.values()].filter(({ status }) => status && !hasCome(status));
    if (
      access.may('basic_details.view') ||
      !coversProgram(access, 'basic_details.view', session.program)
    ) {
      return notHere;
    }
    const people = await this.people.byIds(
      notHere.map(({ personId }) => personId),
      dayOf(session),
    );
    return notHere.filter(({ personId }) => {
      const person = people.get(personId);
      return person && access.may('basic_details.view', person);
    });
  }

  /**
   * The Roster ordered by name, and then whoever else came. It follows the decisions about the day of
   * the Session until that is closed. From then on it is what was stored.
   */
  async everyoneAt(
    session: Pick<FoundSession, 'id' | 'program' | 'startsAt'>,
    day = dayOf(session),
  ): Promise<PersonAt[]> {
    const { program } = session;
    const roster = (await this.people.inSections(program.sectionIds ?? [], day)).filter(
      (person) => ifMissing(person, program) !== null,
    );
    const records = await this.records.of(session.id);
    const expected = new Set(roster.map(({ id }) => id));
    const others = await this.people.byIds(
      [...records.keys()].filter((id) => !expected.has(id)),
      day,
    );
    return [...roster, ...others.values()].map((person) => ({
      person,
      isExpected: expected.has(person.id),
      record: records.get(person.id),
    }));
  }

  /** The same for a closed Session, as it was stored. */
  async #asClosed(session: Session): Promise<PersonAt[]> {
    const records = await this.records.of(session.id);
    const corrections = await this.records.correctionsOf(session.id);
    const people = await this.people.byIds([...records.keys()], dayOf(session));
    const everyone = [...people.values()].map((person) => {
      const record = records.get(person.id);
      return {
        ...{ person, record, isExpected: record?.isExpected ?? false },
        corrections: corrections.get(person.id) ?? [],
      };
    });
    return [
      ...everyone.filter(({ isExpected }) => isExpected),
      ...everyone.filter(({ isExpected }) => !isExpected),
    ];
  }

  /**
   * The Roster with what is recorded about each, and whoever else came. Someone who may only run the
   * Session sees names while it is open and attendance can be taken, and not before or after. What was
   * corrected, and whoever has no attendance left after it, is only for those who may correct.
   */
  async at(session: FoundSession, access: Access): Promise<SessionPeople> {
    const isTaking = session.state === 'open' && session.attendance.timing === 'during';
    const mayName = (person: PersonOnDay) =>
      access.may('basic_details.view', person) || (isTaking && access.may('sessions.run', person));
    const mayCorrect = (person: PersonOnDay) =>
      session.closing !== null &&
      coversProgram(access, 'attendance.correct', session.program) &&
      access.may('attendance.correct', person);
    const everyone = session.closing
      ? (await this.#asClosed(session)).filter(
          ({ person, record, corrections }) =>
            record?.status || (corrections?.length && mayCorrect(person)),
        )
      : await this.everyoneAt(session, this.#rosterDay(session, access));
    const visible = everyone.filter(({ person }) => mayName(person));
    const own = await this.linkedPeople.own();
    // To whoever may see the Section, someone hidden belongs to another one now. If they came, they
    // count as any guest does. That they did not is no longer about this Section.
    const isLeftOut = ({ record }: PersonAt) =>
      session.closing !== null &&
      coversProgram(access, 'basic_details.view', session.program) &&
      !(record?.status && hasCome(record.status));
    return {
      items: visible.map(({ person, isExpected, record, corrections = [] }) => ({
        ...{ person, isExpected },
        record: record?.status ? attendanceRecordFrom(record) : null,
        ...(mayCorrect(person) && {
          corrections: {
            ifMissing: ifMissing(person, session.program),
            made: corrections,
            isOwn: own.has(person.id),
          },
        }),
      })),
      withheld: everyone.filter((one) => !mayName(one.person) && !isLeftOut(one)).length,
    };
  }

  /**
   * The people with this name whom the user may record at the Session. The log keeps that they
   * searched and how many they were shown, but not the name.
   */
  async search(
    name: string,
    session: Session,
    access: Access,
    permission: Permission = 'sessions.run',
  ): Promise<FoundPeople> {
    const found = await this.people.registeredNamed(name, {
      day: dayOf(session),
      sections: access.sections(permission),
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
  #rosterDay(session: Pick<Session, 'startsAt'>, access: Access): IsoDate {
    const [day, today] = [dayOf(session), this.clock.today()];
    return day > today && !access.may('decision_details.view') ? today : day;
  }
}
