import { z } from 'zod';
import { daysAfter, IsoDate } from './calendar.ts';
import { PersonSummary } from './people.ts';
import { SettingName } from './settings.ts';
import { TypedText } from './text.ts';

export const NewProgram = z.object({
  name: SettingName,
  /** Null for an open Program, which everyone may attend and nobody is expected at. */
  sectionIds: z.array(z.uuid()).min(1).max(50).nullable(),
});
export type NewProgram = z.infer<typeof NewProgram>;

/** A recurring gathering the school takes attendance at. */
export const Program = NewProgram.extend({ id: z.uuid(), name: z.string() });
export type Program = z.infer<typeof Program>;

/** Ordered by name. */
export const Programs = z.object({ items: z.array(Program) });

/** How someone was at a Session. The first two came; the others are filled in when it closes. */
export const AttendanceStatus = z.enum(['present', 'late', 'excused', 'absent']);
export type AttendanceStatus = z.infer<typeof AttendanceStatus>;
/** Whether someone came, late or not. */
export const hasCome = (
  status: AttendanceStatus | null | undefined,
): status is 'present' | 'late' => status === 'present' || status === 'late';
/** What someone is who was expected and did not come. */
export const NotHere = AttendanceStatus.extract(['excused', 'absent']);
export type NotHere = z.infer<typeof NotHere>;

export const CheckInMethod = z.enum(['name', 'card']);
export type CheckInMethod = z.infer<typeof CheckInMethod>;

/** Why someone is on record by name instead of with their Member Card. */
export const CheckInReason = z.enum([
  'forgotten',
  'lost',
  'no_card',
  'not_readable',
  /** They were entered later from a paper list. */
  'paper_list',
]);
export type CheckInReason = z.infer<typeof CheckInReason>;

const TimeOfDay = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'must be a time such as 09:30');

/** What an operator can say at the door. */
export const DoorReason = CheckInReason.exclude(['paper_list']);
export type DoorReason = z.infer<typeof DoorReason>;

/** One Session, or a weekly series of them. The date and time are those at the school. */
export const NewSessions = z.object({
  programId: z.uuid(),
  date: IsoDate,
  time: TimeOfDay,
  location: SettingName,
  /** Repeats the Session every seven days, up to and including this day. */
  weeklyUntil: IsoDate.optional(),
});
export type NewSessions = z.infer<typeof NewSessions>;

export const SessionState = z.enum(['scheduled', 'open', 'closed', 'locked']);
export type SessionState = z.infer<typeof SessionState>;

/**
 * When attendance can be taken at a Session. Outside it nobody can be checked in, whatever the state
 * of the Session: one that was left open is still open afterwards.
 */
export const AttendanceWindow = z.object({
  from: z.iso.datetime(),
  until: z.iso.datetime(),
  /** Where this moment is, by the server's clock. */
  timing: z.enum(['before', 'during', 'after']),
});
export type AttendanceWindow = z.infer<typeof AttendanceWindow>;

/** One dated occurrence of a Program. */
export const Session = z.object({
  id: z.uuid(),
  program: Program,
  startsAt: z.iso.datetime(),
  location: z.string(),
  state: SessionState,
  attendance: AttendanceWindow,
  /** How many people came in time, and how many late. */
  present: z.int(),
  late: z.int(),
});
export type Session = z.infer<typeof Session>;

/** Ordered by when they begin. */
export const Sessions = z.object({ items: z.array(Session) });

/** The days to list Sessions of, both included. */
export const SessionsQuery = z
  .object({ from: IsoDate, to: IsoDate })
  .refine(({ from, to }) => from <= to && to < daysAfter(from, 31), {
    path: ['to'],
    message: 'must be from 0 to 30 days after the first day',
  });
export type SessionsQuery = z.infer<typeof SessionsQuery>;

export const SessionDetails = Session.extend({
  /** How many on the Roster have no record yet. Null for an open Program, which has no Roster. */
  missing: z.int().nullable(),
  /**
   * The last day on which its attendance can be entered from a paper list, by the setting of today:
   * the day on which it would lock if it were closed now. Null while it can be taken at the door, once
   * it is closed, when it is too late, and once its month is stored for Auditors.
   */
  canEnterUntil: IsoDate.nullable(),
  /** Since when and by whom the attendance is or was entered from a paper list. */
  enteredLater: z
    .object({
      at: z.iso.datetime(),
      /** The username. */
      by: z.string(),
      /** Null for whoever may not correct attendance. */
      reason: z.string().nullable(),
    })
    .nullable(),
  /** Null until it is closed. */
  closing: z
    .object({
      closedAt: z.iso.datetime(),
      /**
       * The last day on which it can be corrected: its own day and the days of the setting as it was
       * at the closing. After that day it is locked, and before it if its month is stored for
       * Auditors.
       */
      lastDayToCorrect: IsoDate,
      /** How many were expected and did not come, of those whom the user may know about. */
      didNotCome: z.int(),
      /** How many of them were Excused, and so not Absent. Null for whoever may not see Statuses. */
      excused: z.int().nullable(),
    })
    .nullable(),
});
export type SessionDetails = z.infer<typeof SessionDetails>;

/**
 * All that check-in shows of a person, as they were on the day of the Session. The Member Number is
 * null for a Learner. Category and Status are not for operators.
 */
export const Attendee = PersonSummary.omit({
  isLearner: true,
  isFormerLearner: true,
  category: true,
  status: true,
});
export type Attendee = z.infer<typeof Attendee>;

export const AttendanceRecord = z.object({
  status: AttendanceStatus,
  /** When they were checked in, or for others when the Session closed. A correction leaves it. */
  recordedAt: z.iso.datetime(),
  /** Null for someone who was not checked in. */
  method: CheckInMethod.nullable(),
  /** Why it was by name. */
  reason: CheckInReason.nullable(),
  /** The username of who recorded it. */
  recordedBy: z.string(),
  /** Whether the status was corrected after the Session closed. */
  isCorrected: z.boolean(),
});
export type AttendanceRecord = z.infer<typeof AttendanceRecord>;

/** One change to a record after the Session closed. */
export const Correction = z.object({
  /** What was recorded before, or null if nothing was. */
  from: AttendanceStatus.nullable(),
  /** Null for someone who did not come and was not expected. */
  to: AttendanceStatus.nullable(),
  reason: z.string(),
  correctedAt: z.iso.datetime(),
  /** The username of who corrected it. */
  correctedBy: z.string(),
});
export type Correction = z.infer<typeof Correction>;

export const NewCorrection = z.object({
  personId: z.uuid(),
  /**
   * Whoever came is Present or Late. For someone who did not, it must be what `ifMissing` says: a
   * correction cannot excuse someone who was not On Leave.
   */
  status: AttendanceStatus.nullable(),
  reason: TypedText.min(1).max(500),
});
export type NewCorrection = z.infer<typeof NewCorrection>;

export const SessionPeople = z.object({
  /** The Roster ordered by name, and then whoever came without being on it. */
  items: z.array(
    z.object({
      person: Attendee,
      /** Whether they are on the Roster. That of a closed Session is the one it was closed with. */
      isExpected: z.boolean(),
      /** Null for whoever has not come yet, or by a correction was neither there nor expected. */
      record: AttendanceRecord.nullable(),
      /** Only of a closed Session, and for those who may correct it. */
      corrections: z
        .object({
          /**
           * What they are if they did not come, by the decisions that are on record now. It can
           * differ from what they were when the Session closed. Null if they were not expected.
           */
          ifMissing: NotHere.nullable(),
          /** The first one first. */
          made: z.array(Correction),
          /** Whether the user is or was linked to this person. Then another officer corrects it. */
          isOwn: z.boolean(),
        })
        .optional(),
    }),
  ),
  /**
   * How many more there are whose names the user may not see, or not at this time. At a closed
   * Session, a user limited to its Sections is told of those who came and not of the others.
   */
  withheld: z.int(),
});
export type SessionPeople = z.infer<typeof SessionPeople>;

export const NameSearch = z.object({
  /** Parts of the name. Single letters may only add to a longer part: alone they fit nearly everyone. */
  name: TypedText.max(100).refine((name) => /\S\S/u.test(name), {
    message: 'must have a word of at least 2 characters',
  }),
});
export type NameSearch = z.infer<typeof NameSearch>;

export const FoundPeople = z.object({
  /** The first few, ordered by name. */
  items: z.array(Attendee),
  hasMore: z.boolean(),
});
export type FoundPeople = z.infer<typeof FoundPeople>;

export const CheckInByName = z.object({ personId: z.uuid(), reason: DoorReason });
export type CheckInByName = z.infer<typeof CheckInByName>;

/** Why the attendance of a past Session is entered from a paper list. */
export const NewLaterEntry = z.object({ reason: TypedText.min(1).max(500) });
export type NewLaterEntry = z.infer<typeof NewLaterEntry>;

/** Someone on that list. */
export const EnteredPerson = z.object({
  personId: z.uuid(),
  status: AttendanceStatus.extract(['present', 'late']),
});
export type EnteredPerson = z.infer<typeof EnteredPerson>;

export const CheckedIn = z.object({
  person: Attendee,
  /** What is on record, which for a repeat is what the first check-in recorded. */
  record: AttendanceRecord,
  /** Whether they had been checked in before, and so are not counted again. */
  isRepeat: z.boolean(),
  /** Whether they are a Suspended Member on the day of the Session, which operators are told. */
  isSuspended: z.boolean(),
});
export type CheckedIn = z.infer<typeof CheckedIn>;

/** What a scanner read, exactly as it is. It may be any QR code, and nobody typed it. */
export const CardScan = z.object({
  /** At most what a QR code can hold. As secret as a password if it is from a Member Card. */
  text: z.string().max(7089),
});
export type CardScan = z.infer<typeof CardScan>;

/** Why a card does not check anyone in. */
export const CardRefusal = z.enum([
  'card_unknown',
  'card_cancelled',
  'member_terminated',
  'learner_has_left',
  'not_registered',
]);
export type CardRefusal = z.infer<typeof CardRefusal>;

/** What came of a scan. A refused card is an answer, not an error, so that it can name its owner. */
export const ScanResult = z.discriminatedUnion('outcome', [
  CheckedIn.extend({ outcome: z.literal('checked_in') }),
  z.object({
    outcome: z.literal('refused'),
    reason: CardRefusal,
    /** Whose card it is. Null if it is nobody's, or theirs who is not in the register themselves. */
    person: Attendee.nullable(),
    /** What is on record for that person already, perhaps because they came with a newer card. */
    record: AttendanceRecord.nullable(),
  }),
]);
export type ScanResult = z.infer<typeof ScanResult>;
