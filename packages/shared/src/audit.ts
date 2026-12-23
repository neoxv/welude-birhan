import { z } from 'zod';
import { IsoDate, yearRange } from './calendar.ts';

/** `<area>.<name>`, such as `identity.role_granted`. */
const Name = z.string().regex(/^\w+\.\w+$/);
const Identifier = z
  .string()
  .trim()
  .regex(/^[\w.:-]{1,100}$/, 'must be an identifier');
const SearchDate = IsoDate.refine((date) => {
  const year = Number(date.slice(0, 4));
  return year >= yearRange.first && year <= yearRange.last;
}, `must be in a year from ${yearRange.first} to ${yearRange.last}`);

/** What to look for in the audit log. An entry must match everything that is given. */
export const AuditSearch = z.strictObject({
  /** Who did it. */
  userId: z.uuid().optional(),
  /** Whom it is about: the id of a Person, or their Member Number. */
  person: Identifier.optional(),
  recordType: Name.optional(),
  recordId: Identifier.optional(),
  action: Name.optional(),
  /** Whole days in Addis Ababa, both included. */
  from: SearchDate.optional(),
  to: SearchDate.optional(),
  /** Continues after this entry, with older ones: `older` of the previous page. */
  before: z.uuid().optional(),
});
export type AuditSearch = z.infer<typeof AuditSearch>;

export const AuditEntrySummary = z.object({
  id: z.uuid(),
  recordedAt: z.iso.datetime(),
  /** Null for the system itself, and for someone who had not signed in. */
  user: z.object({ id: z.uuid(), username: z.string() }).nullable(),
  /** `<area>.<what_happened>`. Its text is at `<area>:audit.<what_happened>`. */
  action: z.string(),
  record: z
    .object({
      /** `<area>.<kind>`. Its text is at `<area>:records.<kind>`. */
      type: z.string(),
      id: z.string(),
      /** What people call the record, if the module that owns it says so. Never a person's name. */
      name: z.string().nullable(),
    })
    .nullable(),
  /** The Person it is about. Their name is deliberately not here. */
  person: z.object({ id: z.uuid(), memberNumber: z.string().nullable() }).nullable(),
});
export type AuditEntrySummary = z.infer<typeof AuditEntrySummary>;

export const AuditEntries = z.object({
  /** Newest first. */
  items: z.array(AuditEntrySummary),
  /** Give this as `before` to get the next page. Null on the last one. */
  older: z.uuid().nullable(),
});

/** A changed field. For a sensitive one, the log holds only that it changed. */
export const AuditedChange = z.union([
  z.object({ sensitive: z.literal(true) }),
  z.object({ old: z.json(), new: z.json() }),
]);

export const AuditEntry = AuditEntrySummary.extend({
  /** By field, whose text is at `<area of the action>:fields.<field>`. */
  changes: z.record(z.string(), AuditedChange),
  /** What else is known about it, with texts in the same place. */
  details: z.record(z.string(), z.json()),
  /** What people call the records whose ids are among the values, by id. */
  names: z.record(z.uuid(), z.string()),
});
export type AuditEntry = z.infer<typeof AuditEntry>;

/** Everything that the log has entries for, to choose from. */
export const AuditFilters = z.object({
  users: z.array(z.object({ id: z.uuid(), username: z.string() })),
  recordTypes: z.array(z.string()),
  actions: z.array(z.string()),
});
export type AuditFilters = z.infer<typeof AuditFilters>;
