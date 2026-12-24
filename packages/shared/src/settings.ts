import { z } from 'zod';
import { IsoDate, type ReadText } from './calendar.ts';
import { EnglishText } from './text.ts';

/** A name an administrator gives. It is in English; Amharic comes from the translation files. */
export const SettingName = EnglishText;

/** An age-based division of the school, with the ages that fit it on the day asked about. */
export const Section = z.object({
  id: z.uuid(),
  /** Leads to the translations of the name. */
  code: z.string(),
  name: z.string(),
  /** Begins the Member Numbers issued in this Section. */
  letter: z.string(),
  /** In completed years, both included. Without a `maxAge` there is no upper limit. */
  minAge: z.int(),
  maxAge: z.int().nullable(),
});
export type Section = z.infer<typeof Section>;

/** Ordered by age. */
export const Sections = z.object({ items: z.array(Section) });

/** The Section for someone of this age, or undefined for a child too young for any. */
export function sectionForAge(sections: readonly Section[], age: number): Section | undefined {
  return sections.find(({ minAge, maxAge }) => minAge <= age && (maxAge === null || age <= maxAge));
}

export const SectionChange = z
  .object({
    name: SettingName,
    letter: z
      .string()
      .trim()
      .toUpperCase()
      .regex(/^[A-Z]$/, 'must be one letter from A to Z'),
  })
  .partial();
export type SectionChange = z.infer<typeof SectionChange>;

const Age = z.int().min(0).max(120);
export const AgeBand = z.object({ sectionId: z.uuid(), minAge: Age, maxAge: Age.nullable() });
export type AgeBand = z.infer<typeof AgeBand>;

/** The ages of every Section from one day until the next set starts. Ordered by age. */
export const AgeBandSet = z.object({
  /** Null for the first set, which has always applied. */
  startsOn: IsoDate.nullable(),
  bands: z.array(AgeBand),
});
export type AgeBandSet = z.infer<typeof AgeBandSet>;

/** Ordered by day: past sets, the present one and those planned. */
export const AgeBandSets = z.object({ items: z.array(AgeBandSet) });

export const NewAgeBandSet = AgeBandSet.extend({ startsOn: IsoDate });
export type NewAgeBandSet = z.infer<typeof NewAgeBandSet>;

/** The lists that forms offer to choose from. */
export const ListName = z.enum([
  'relationships',
  'education_levels',
  'employment',
  'occupations',
  'skills',
  'repentance_statuses',
  'termination_reasons',
]);
export type ListName = z.infer<typeof ListName>;

export const ListItem = z.object({
  id: z.uuid(),
  /** What rules in the code know it by, and what leads to its translations. Null if added later. */
  code: z.string().nullable(),
  name: z.string(),
  /** Not offered any more, but still shown where it was chosen before. */
  retired: z.boolean(),
  /** A rule depends on it, so it cannot be retired. */
  fixed: z.boolean(),
});
export type ListItem = z.infer<typeof ListItem>;

/** Every list with all its items in order, including the retired ones. */
export const Lists = z.object({ lists: z.record(ListName, z.array(ListItem)) });
export type Lists = z.infer<typeof Lists>;

export const NewListItem = z.object({ name: SettingName });
export type NewListItem = z.infer<typeof NewListItem>;

export const ListItemChange = z.object({ name: SettingName, retired: z.boolean() }).partial();
export type ListItemChange = z.infer<typeof ListItemChange>;

export const UnitType = z.enum([
  'assembly',
  'council',
  'office',
  'board',
  'coordination',
  'department',
  'sub_department',
]);
export type UnitType = z.infer<typeof UnitType>;

export const NewUnit = z.object({
  type: UnitType,
  name: SettingName,
  /** The unit it belongs to, or null at the top. */
  parentId: z.uuid().nullable(),
  /** Null if it has always been active, as far as the system knows. */
  startsOn: IsoDate.nullable(),
  /** The last day, or null for no end. */
  endsOn: IsoDate.nullable(),
});
export type NewUnit = z.infer<typeof NewUnit>;

export const UnitChange = NewUnit.partial();
export type UnitChange = z.infer<typeof UnitChange>;

/** A part of the school's organization, such as a Department. Not a Section. */
export const Unit = NewUnit.extend({
  id: z.uuid(),
  /** Leads to the translations of the name. Null if added later. */
  code: z.string().nullable(),
  name: z.string(),
  /** Whether it is active today, which it is only while every unit above it is. */
  active: z.boolean(),
});
export type Unit = z.infer<typeof Unit>;

export const Units = z.object({ items: z.array(Unit) });

/** The numbers behind the rules. */
export const Thresholds = z.object({
  /** After this many wrong passwords in a row, an account locks. */
  failedAttempts: z.int().min(3).max(20),
  /** After this many minutes without a request, a session ends. */
  idleMinutes: z.int().min(5).max(480),
  /** Someone who comes this many minutes after the start of a Session is still Present. */
  lateGraceMinutes: z.int().min(0).max(180),
  /** This many days after a Session, its attendance can no longer change. */
  lockingDays: z.int().min(1).max(90),
});
export type Thresholds = z.infer<typeof Thresholds>;

export const ThresholdsChange = Thresholds.partial();
export type ThresholdsChange = z.infer<typeof ThresholdsChange>;

/**
 * How Member Numbers are written. Always a Section letter, two digits of the Ethiopian year joined
 * and a sequence, because then two numbers never look alike, whatever formats were used: each letter
 * and year has one sequence, which goes on when the format changes. ADR 0002 rules out fewer digits.
 */
export const MemberNumberFormat = z.object({
  /** Between the year and the sequence. */
  separator: z.enum(['none', 'hyphen']),
  sequenceDigits: z.int().min(4).max(6),
});
export type MemberNumberFormat = z.infer<typeof MemberNumberFormat>;

export const MemberNumberFormatChange = MemberNumberFormat.partial();
export type MemberNumberFormatChange = z.infer<typeof MemberNumberFormatChange>;

/** Such as `C190001`. `year` is that of the Ethiopian calendar. */
export function writeMemberNumber(
  { letter, year, sequence }: { letter: string; year: number; sequence: number },
  { separator, sequenceDigits }: MemberNumberFormat,
): string {
  const hyphen = separator === 'hyphen' ? '-' : '';
  const digits = String(sequence).padStart(sequenceDigits, '0');
  return `${letter}${String(year % 100).padStart(2, '0')}${hyphen}${digits}`;
}

/** Whether a text is written like a Member Number of any format, which need not have been issued. */
export const isLikeMemberNumber = (text: string): boolean =>
  /^[A-Z]\d{2}[\s-]?\d{4,6}$/i.test(text.trim());

const SettingValue = z.union([z.string(), z.number(), z.boolean(), z.null()]);

/** One change to the settings. */
export const SettingChange = z.object({
  id: z.uuid(),
  recordedAt: z.iso.datetime(),
  /** Who made it. Null for the system itself. */
  username: z.string().nullable(),
  action: z.string(),
  recordType: z.string(),
  recordId: z.string(),
  changes: z.record(z.string(), z.object({ old: SettingValue, new: SettingValue })),
  /** The day from which it applies, if someone chose one. */
  startsOn: IsoDate.nullable(),
});
export type SettingChange = z.infer<typeof SettingChange>;

export const SettingHistory = z.object({
  /** The latest first. */
  items: z.array(SettingChange),
  /** Today's names of the Sections, units and list items whose identifiers are in `items`. */
  names: z.record(
    z.uuid(),
    z.object({ texts: z.string(), code: z.string().nullable(), name: z.string() }),
  ),
  /** Send it as `before` to get earlier changes. Null if there are none. */
  next: z.int().nullable(),
});
export type SettingHistory = z.infer<typeof SettingHistory>;

export const SettingHistoryQuery = z.object({
  before: z.coerce.number().int().positive().optional(),
});
export type SettingHistoryQuery = z.infer<typeof SettingHistoryQuery>;

/**
 * A name from the settings in the user's language. `texts` is the place of its translations in
 * `settings.json`: `sections`, `units` or `items.<list>`. The translation is that of the original
 * name, so a name that an administrator has changed or added is shown as it was typed.
 */
export function nameOf(
  t: ReadText,
  texts: string,
  { code, name }: { code: string | null; name: string },
): string {
  if (!code) return name;
  const key = `settings:${texts}.${code}`;
  return t(key, { lng: 'en' }) === name ? t(key, {}) : name;
}
