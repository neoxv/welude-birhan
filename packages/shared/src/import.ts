import { z } from 'zod';
import { RecordedDate } from './calendar.ts';
import { DuplicateReason } from './duplicates.ts';
import { Gender, MissingDetail, Names, PersonSummary } from './people.ts';
import { Standing } from './standing.ts';

/** The largest file that is taken, and the most people in it. */
export const MAX_IMPORT_BYTES = 5 * 1024 * 1024;
export const MAX_IMPORT_ROWS = 5_000;
/** So many rows with the example of the template are named at most. */
export const MOST_EXAMPLES = 20;

/**
 * The columns of the template, in order. The heading of each is the English text at
 * `import:columns.<column>.name`, by which it is found in a file wherever it has been moved to.
 */
export const ImportColumn = z.enum([
  'givenName',
  'fatherName',
  'grandfatherName',
  'gender',
  'birthDate',
  'estimatedAge',
  'phone',
  'otherPhone',
  'guardianGivenName',
  'guardianFatherName',
  'guardianGrandfatherName',
  'guardianPhone',
  'guardianRelationship',
  'consentMethod',
  'consentDate',
  'section',
  'category',
  'yearJoined',
  'oldPaperId',
  'completionVerified',
  'regularSince',
  'believerDeclared',
  'bylawsAccepted',
  'churchEducation',
  'formerSchool',
  'transferLetter',
  'honoraryDecision',
  'status',
  'statusSince',
  'statusUntil',
  'statusReason',
  'statusDecision',
  'terminationReason',
  'terminationLetter',
  'baptismalName',
  'placeOfBirth',
  'subCity',
  'woreda',
  'kebele',
  'houseNumber',
  'landmark',
  'emergencyName',
  'emergencyPhone',
  'educationLevel',
  'fieldOfStudy',
  'occupation',
  'employment',
  'skills',
]);
export type ImportColumn = z.infer<typeof ImportColumn>;

/** What can be wrong in a cell before any rule of the register is asked. */
export const ImportProblemReason = z.enum([
  'missing',
  'formula',
  'cell_error',
  'cell_damaged',
  'changed_to_date',
  'changed_number',
  'merged',
  'name_wrong',
  'phone_wrong',
  'text_wrong',
  'reference_wrong',
  'reason_wrong',
  'not_in_list',
  'not_yes_or_no',
  'date_wrong',
  'full_date_wrong',
  'no_such_day',
  'no_such_month',
  'year_out_of_range',
  'age_wrong',
  'date_and_age',
  'guardians_of_each_other',
  'only_for_members',
  'not_for_category',
  'not_for_status',
]);
export type ImportProblemReason = z.infer<typeof ImportProblemReason>;

export const ImportProblem = z.object({
  /** Null if it is about the row as a whole. */
  column: ImportColumn.nullable(),
  /**
   * `<area>.<reason>`, whose text is at `<area>:errors.<reason>`: one of `ImportProblemReason` in the
   * area `import`, or the refusal that registration would give.
   */
  code: z.string(),
});
export type ImportProblem = z.infer<typeof ImportProblem>;

/** What is no error, but should be known before the row enters the register. */
export const ImportNotice = z.enum([
  /** A completion that the Form needs was not proven. */
  'not_verified',
  /** The old paper ID is written like a Member Number, but nobody on record has it. */
  'like_member_number',
  /** Nobody sees the row in the spreadsheet, so it may be there by mistake. */
  'hidden_row',
  /** So many people resemble this one that only the most alike are listed. */
  'more_duplicates',
  /**
   * These four are added by the commit. The person was on record already or is in another row too, so
   * something in this row was not taken over: the guardian, the consent, or something about the
   * Membership.
   */
  'guardian_not_taken',
  'consent_not_taken',
  'membership_not_taken',
  /** The guardian in this row took the place of the primary guardian on record. */
  'guardian_replaced',
]);
export type ImportNotice = z.infer<typeof ImportNotice>;

/**
 * `error` if anything is wrong, `duplicate` as long as an officer has to say whether the person or the
 * guardian is somebody else in the register or the file, and otherwise `ready`. Each row counts once,
 * in this order. An officer can leave a row out. Once a row is committed, nothing about it changes.
 */
export const ImportRowState = z.enum(['error', 'duplicate', 'ready', 'left_out', 'committed']);
export type ImportRowState = z.infer<typeof ImportRowState>;

/** Why two people may be the same. Papers are compared only here, for they are typed all at once. */
export const ImportDuplicateReason = z.enum([
  ...DuplicateReason.options,
  /** The same old paper ID, however it is written. */
  'old_paper_id',
  /** What was typed as the old paper ID is the Member Number of the other. */
  'member_number',
]);
export type ImportDuplicateReason = z.infer<typeof ImportDuplicateReason>;

const About = z.enum(['person', 'guardian']);

/** Whether two people who resemble each other are the same. */
export const SameOrOther = z.enum(['same', 'other']);
export type SameOrOther = z.infer<typeof SameOrOther>;

export const ImportDuplicate = z.object({
  id: z.uuid(),
  /** Whom in this row it is about. */
  about: About,
  reasons: z.array(ImportDuplicateReason),
  /**
   * The guardian is taken for this person without a question, so that brothers and sisters share one:
   * they have the very names and a phone in common, nobody else is alike, their row has no error, and
   * they could be the parent by age.
   */
  isSame: z.boolean(),
  /** Whom they resemble: someone in the register, or else in another row of the file. */
  person: PersonSummary.nullable(),
  row: z.object({ number: z.int(), as: About, name: z.string() }).nullable(),
  /** What an officer decided. Null as long as nobody did, and where there is no question. */
  answer: SameOrOther.nullable(),
  /** False for someone who is named as their own guardian: that cannot be meant. */
  canBeSame: z.boolean(),
});
export type ImportDuplicate = z.infer<typeof ImportDuplicate>;

/** Whether a commit registered the person of a row, or they were on record already. */
export const ImportOutcome = z.enum(['registered', 'on_record']);
export type ImportOutcome = z.infer<typeof ImportOutcome>;

/** A date in a row. All are to be typed in the Ethiopian calendar. */
export const ImportDate = z.object({
  column: ImportColumn,
  /** As it was understood. Null if the Ethiopian calendar has no such date. */
  date: RecordedDate.nullable(),
  /** The same digits as a Gregorian date, if they make sense only so. Null otherwise. */
  asGregorian: RecordedDate.nullable(),
});
export type ImportDate = z.infer<typeof ImportDate>;

export const ImportRow = z.object({
  id: z.uuid(),
  /** As the spreadsheet counts. */
  number: z.int(),
  /** The three names as they were typed. */
  name: z.string(),
  state: ImportRowState,
  /**
   * The file is right, but a commit found that the row does not fit the register. It can be decided
   * about and tried again, while a row with errors in the file cannot.
   */
  isSentBack: z.boolean(),
  problems: z.array(ImportProblem),
  notices: z.array(ImportNotice),
  /** What would make the profile incomplete. Empty for a row with errors. */
  missing: z.array(MissingDetail),
  duplicates: z.array(ImportDuplicate),
  /** Who it is in the register, once it is committed, and whether that registered them. */
  committed: z.object({ personId: z.uuid(), outcome: ImportOutcome }).nullable(),
  dates: z.array(ImportDate),
});
export type ImportRow = z.infer<typeof ImportRow>;

/** Rows that entered the register together. */
export const ImportCommit = z.object({
  id: z.uuid(),
  committedAt: z.iso.datetime(),
  /** The username. */
  committedBy: z.string(),
  rows: z.int(),
  /** How many of them were registered, and how many had been before. */
  registered: z.int(),
  onRecord: z.int(),
  /** Guardians who were recorded with them, and were not on record. */
  guardians: z.int(),
});
export type ImportCommit = z.infer<typeof ImportCommit>;

export const ImportBatch = z.object({
  id: z.uuid(),
  fileName: z.string(),
  uploadedAt: z.iso.datetime(),
  /** The username. */
  uploadedBy: z.string(),
  counts: z.object({
    rows: z.int(),
    error: z.int(),
    duplicate: z.int(),
    ready: z.int(),
    leftOut: z.int(),
    committed: z.int(),
  }),
  /** The latest first. */
  commits: z.array(ImportCommit),
  /** Rows with the example of the template, which were left out: at most `MOST_EXAMPLES` of them. */
  exampleRows: z.array(z.int()),
  /** Columns that are not in the file, and so count as empty. */
  absentColumns: z.array(ImportColumn),
});
export type ImportBatch = z.infer<typeof ImportBatch>;

/** One file, with the numbers of the rows that can be committed now. */
export const OpenedImportBatch = ImportBatch.extend({ readyRows: z.array(z.int()) });
export type OpenedImportBatch = z.infer<typeof OpenedImportBatch>;

/** The latest first. */
export const ImportBatches = z.object({
  items: z.array(ImportBatch),
  /** Whether it is known who the user is. If not, a row about themselves does not go back. */
  isLinked: z.boolean(),
});

export const ImportRowsQuery = z.object({
  state: ImportRowState.optional(),
  page: z.coerce.number().int().min(1).default(1),
});
export type ImportRowsQuery = z.infer<typeof ImportRowsQuery>;

/** One page, in the order of the file. */
export const ImportRows = z.object({
  items: z.array(ImportRow),
  /** How many there are on all pages. */
  total: z.int(),
  pageSize: z.int(),
});
export type ImportRows = z.infer<typeof ImportRows>;

/** What an officer decides about a row, all of it at once. It can change until the row is committed. */
export const ImportRowDecision = z.object({
  /** The row does not enter the register, now or later. */
  leaveOut: z.boolean(),
  /** About those whom the row resembles, by the id of the question. The others stay undecided. */
  answers: z.array(z.object({ id: z.uuid(), answer: SameOrOther })).max(100),
});
export type ImportRowDecision = z.infer<typeof ImportRowDecision>;

/** The numbers of the rows that shall enter the register, all of them together or none. */
export const ImportCommitRequest = z.object({
  rows: z.array(z.int().positive()).min(1).max(MAX_IMPORT_ROWS),
});
export type ImportCommitRequest = z.infer<typeof ImportCommitRequest>;

export const ImportCommitted = z.object({
  /** Null if none of the rows entered the register. */
  commit: ImportCommit.nullable(),
  /** How many of the rows were committed before, such as by the same request. */
  before: z.int(),
  /**
   * Rows that did not enter the register, by their number, with their state now. A row that is still
   * `ready` is the same person as another row, which was sent back.
   */
  waiting: z.array(z.object({ number: z.int(), state: ImportRowState })),
});
export type ImportCommitted = z.infer<typeof ImportCommitted>;

/** Someone in a row or in the register, to be compared with another. */
const Compared = Names.extend({
  gender: Gender.nullable(),
  birthDate: RecordedDate.nullable(),
  phones: z.array(z.string()),
  sectionId: z.uuid().nullable(),
  /** The primary guardian: the present one, or whom the row names. */
  guardian: Names.nullable(),
  ...Standing.shape,
});
export type Compared = z.infer<typeof Compared>;

/** A row beside everyone in the register or in the file whom it resembles. */
export const ImportComparison = z.object({
  row: ImportRow,
  person: Compared,
  guardian: Compared.nullable(),
  /** By the ids of the questions. */
  others: z.array(Compared.extend({ id: z.uuid() })),
});
export type ImportComparison = z.infer<typeof ImportComparison>;

/** The rows of files in which a person came into the register, or as whose guardian. */
export const ImportOrigins = z.object({
  items: z.array(
    z.object({
      batchId: z.uuid(),
      fileName: z.string(),
      row: z.int(),
      as: About,
      outcome: ImportOutcome,
      committedAt: z.iso.datetime(),
      committedBy: z.string(),
    }),
  ),
});
export type ImportOrigins = z.infer<typeof ImportOrigins>;

/**
 * What is wrong with a heading. In a refusal, `path` is the letter of the column or its id. The last
 * is `more`, without a path, if there are more than are listed.
 */
export const HeadingProblem = z.enum(['unknown', 'twice', 'missing', 'more']);
export type HeadingProblem = z.infer<typeof HeadingProblem>;
