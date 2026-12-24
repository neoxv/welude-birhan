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

export const CheckInMethod = z.enum(['name', 'card']);
export type CheckInMethod = z.infer<typeof CheckInMethod>;

/** Why someone is checked in by name instead of with their Member Card. */
export const CheckInReason = z.enum(['forgotten', 'lost', 'no_card', 'not_readable']);
export type CheckInReason = z.infer<typeof CheckInReason>;

const TimeOfDay = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'must be a time such as 09:30');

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

export const SessionState = z.enum(['scheduled', 'open', 'closed']);
export type SessionState = z.infer<typeof SessionState>;

/** One dated occurrence of a Program. */
export const Session = z.object({
  id: z.uuid(),
  program: Program,
  startsAt: z.iso.datetime(),
  location: z.string(),
  state: SessionState,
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

export const SessionDetails = Session.extend({
  attendance: AttendanceWindow,
  /** How many on the Roster have not come. Null for an open Program, which has no Roster. */
  missing: z.int().nullable(),
});
export type SessionDetails = z.infer<typeof SessionDetails>;

/**
 * All that check-in shows of a person, as they were on the day of the Session. The Member Number is
 * null for a Learner. Category and Status are not for operators.
 */
export const Attendee = PersonSummary.omit({ isLearner: true, category: true, status: true });
export type Attendee = z.infer<typeof Attendee>;

export const AttendanceRecord = z.object({
  status: AttendanceStatus,
  recordedAt: z.iso.datetime(),
  /** Null for someone who did not come. */
  method: CheckInMethod.nullable(),
  /** Why it was by name. */
  reason: CheckInReason.nullable(),
  /** The username of who recorded it. */
  recordedBy: z.string(),
});
export type AttendanceRecord = z.infer<typeof AttendanceRecord>;

export const SessionPeople = z.object({
  /** The Roster ordered by name, and then whoever came without being on it. */
  items: z.array(
    z.object({
      person: Attendee,
      /** Whether they are on the Roster. */
      isExpected: z.boolean(),
      record: AttendanceRecord.nullable(),
    }),
  ),
  /** How many more there are whose names the user may not see, or not at this time. */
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

export const CheckInByName = z.object({ personId: z.uuid(), reason: CheckInReason });
export type CheckInByName = z.infer<typeof CheckInByName>;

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
  'not_registered',
]);
export type CardRefusal = z.infer<typeof CardRefusal>;

/** What came of a scan. A refused card is an answer, not an error, so that it can name its owner. */
export const ScanResult = z.discriminatedUnion('outcome', [
  CheckedIn.extend({ outcome: z.literal('checked_in') }),
  z.object({
    outcome: z.literal('refused'),
    reason: CardRefusal,
    /** Whose card it is. Null if it is nobody's. */
    person: Attendee.nullable(),
  }),
]);
export type ScanResult = z.infer<typeof ScanResult>;
