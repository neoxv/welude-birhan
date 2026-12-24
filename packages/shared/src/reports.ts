import { z } from 'zod';
import { IsoDate } from './calendar.ts';
import { Gender, PersonSummary } from './people.ts';
import { PeopleSearch } from './people-search.ts';
import { Category, Status } from './standing.ts';

export const ReportFormat = z.enum(['xlsx', 'pdf', 'csv']);
export type ReportFormat = z.infer<typeof ReportFormat>;

/** For reports that are not a list: a CSV file holds one table and nothing about it. */
export const SummaryFormat = ReportFormat.exclude(['csv']);
export type SummaryFormat = z.infer<typeof SummaryFormat>;

/** Which Learners and Members a report is about: the search of the register, on any day until today. */
export const MemberReport = z.object({
  search: PeopleSearch.prefault({}),
  /** Today, if left out. Section, Category, Status and age are those of this day. */
  day: IsoDate.optional(),
});
export type MemberReport = z.infer<typeof MemberReport>;

export const MemberListQuery = MemberReport.extend({
  page: z.int().min(1).default(1),
});
export type MemberListQuery = z.infer<typeof MemberListQuery>;

export const MemberListFile = MemberReport.extend({
  format: ReportFormat,
  /** Adds gender, birth date, age and phone, for those whose personal details the user may see. */
  withPersonalDetails: z.boolean().default(false),
});
export type MemberListFile = z.infer<typeof MemberListFile>;

export const MemberSummaryFile = MemberReport.extend({ format: SummaryFormat });
export type MemberSummaryFile = z.infer<typeof MemberSummaryFile>;

/**
 * Totals of the whole school, for whoever may not see names. It takes no filters: with them, a total
 * of one or none would answer a question about a person.
 */
export const SchoolTotalsQuery = z.strictObject({ day: IsoDate.optional() });
export type SchoolTotalsQuery = z.infer<typeof SchoolTotalsQuery>;

export const SchoolTotalsFile = SchoolTotalsQuery.extend({ format: SummaryFormat });
export type SchoolTotalsFile = z.infer<typeof SchoolTotalsFile>;

/** One page of a report, ordered by name, as everyone was on the day. */
export const MemberList = z.object({
  day: IsoDate,
  items: z.array(PersonSummary),
  /** How many there are on all pages. */
  total: z.int(),
  pageSize: z.int(),
});
export type MemberList = z.infer<typeof MemberList>;

/** Everyone is counted in exactly one of these. */
export const Counts = z.object({
  /** Members who had not left. */
  members: z.int(),
  /** Members whose Status was Terminated. */
  terminated: z.int(),
  learners: z.int(),
});
export type Counts = z.infer<typeof Counts>;

/** Four ways to count the same people. The rows of each add up to `total`. */
export const MemberSummary = z.object({
  day: IsoDate,
  total: Counts,
  /** Learners have no Category, and their row has null in its place. */
  byCategory: z.array(Counts.extend({ category: Category.nullable() })),
  /** Learners have no Status either. */
  byStatus: z.array(Counts.extend({ status: Status.nullable() })),
  /** Null for whoever had no Section. That row, like the next, is there only if it counts someone. */
  bySection: z.array(Counts.extend({ sectionId: z.uuid().nullable() })),
  /** Null for those whose gender the user may not see, because they are in another Section today. */
  byGender: z.array(Counts.extend({ gender: Gender.nullable() })),
});
export type MemberSummary = z.infer<typeof MemberSummary>;
