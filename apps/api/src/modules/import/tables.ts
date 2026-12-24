import type { DuplicateReason } from '@wbssms/shared/duplicates';
import type {
  ImportColumn,
  ImportNotice,
  ImportOutcome,
  ImportProblem,
  ImportRowState,
  SameOrOther,
} from '@wbssms/shared/import';
import type { MissingDetail, NewPerson } from '@wbssms/shared/people';
import {
  boolean,
  customType,
  integer,
  jsonb,
  pgSchema,
  text,
  timestamp,
  uuid,
} from 'drizzle-orm/pg-core';
import type { ExistingMember } from '../membership/index.ts';
import type { PeopleRow } from './people-sheet.ts';

const schema = pgSchema('import');

const bytea = customType<{ data: Buffer }>({ dataType: () => 'bytea' });

export const batch = schema.table('batch', {
  id: uuid('id').primaryKey(),
  fileName: text('file_name').notNull(),
  file: bytea('file').notNull(),
  uploadedAt: timestamp('uploaded_at', { withTimezone: true }).notNull(),
  uploadedBy: uuid('uploaded_by').notNull(),
  uploadedByUsername: text('uploaded_by_username').notNull(),
  exampleRows: integer('example_rows').array().notNull(),
  absentColumns: text('absent_columns').array().$type<ImportColumn[]>().notNull(),
});

/** What would enter the register. Someone without a Membership is a Learner. */
export interface PersonToImport {
  person: NewPerson;
  member: ExistingMember | null;
}

export const row = schema.table('row', {
  id: uuid('id').primaryKey(),
  batchId: uuid('batch_id').notNull(),
  number: integer('number').notNull(),
  cells: jsonb('cells').$type<PeopleRow['cells']>().notNull(),
  state: text('state').$type<ImportRowState>().notNull(),
  record: jsonb('record').$type<PersonToImport>(),
  problems: jsonb('problems').$type<ImportProblem[]>().notNull(),
  notices: text('notices').array().$type<ImportNotice[]>().notNull(),
  missing: text('missing').array().$type<MissingDetail[]>().notNull(),
  /** These four are there once the row is in the register, the guardian only if the row names one. */
  commitId: uuid('commit_id'),
  personId: uuid('person_id'),
  guardianId: uuid('guardian_id'),
  outcome: text('outcome').$type<ImportOutcome>(),
});

export const commit = schema.table('commit', {
  id: uuid('id').primaryKey(),
  batchId: uuid('batch_id').notNull(),
  committedAt: timestamp('committed_at', { withTimezone: true }).notNull(),
  committedBy: uuid('committed_by').notNull(),
  committedByUsername: text('committed_by_username').notNull(),
  rows: integer('rows').notNull(),
  registered: integer('registered').notNull(),
  onRecord: integer('on_record').notNull(),
  guardians: integer('guardians').notNull(),
});

export const possibleDuplicate = schema.table('possible_duplicate', {
  id: uuid('id').primaryKey(),
  rowId: uuid('row_id').notNull(),
  about: text('about').$type<'person' | 'guardian'>().notNull(),
  personId: uuid('person_id'),
  otherRowId: uuid('other_row_id'),
  otherAs: text('other_as').$type<'person' | 'guardian'>(),
  reasons: text('reasons').array().$type<DuplicateReason[]>().notNull(),
  isSame: boolean('is_same').notNull(),
  answer: text('answer').$type<SameOrOther>(),
  answeredAt: timestamp('answered_at', { withTimezone: true }),
  answeredBy: uuid('answered_by'),
  answeredByUsername: text('answered_by_username'),
});
