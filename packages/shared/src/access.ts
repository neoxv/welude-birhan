import { z, type ZodType } from 'zod';
import type { Role, RoleGrant } from './identity.ts';

/**
 * Everything a user may be allowed to do, one for each cell of the spec's access table.
 * `<field group>.view` and `<field group>.edit` are about the details of a person.
 */
export const Permission = z.enum([
  /** Name, Member Number, Section, Category and Status. */
  'basic_details.view',
  'basic_details.edit',
  /** Contact, family, education and work. */
  'personal_details.view',
  'personal_details.edit',
  'spiritual_details.view',
  'spiritual_details.edit',
  /** Why a Member's standing changed: reasons, minute numbers and letters. */
  'decision_details.view',
  /** Register people and file Forms. */
  'people.register',
  'duplicates.resolve',
  'import.upload',
  'import.commit',
  'decisions.record',
  /** Record that a Learner has left the school or died, and that they came back. */
  'departures.record',
  /** Put right what was copied wrongly from the papers of a Membership. */
  'memberships.correct',
  /** The follow-up lists, each for the roles that act on it. */
  'follow_up.turned_18',
  'follow_up.ages',
  'follow_up.guardians',
  'follow_up.probations',
  'follow_up.sections',
  'follow_up.old_dates',
  'cards.manage',
  'programs.manage',
  /** Set up, open, run and close Sessions, and check people in. */
  'sessions.run',
  /** Correct what is recorded about a closed Session, and see what was corrected and why. */
  'attendance.correct',
  /** Reports that name people. */
  'reports.view',
  /** Reports that only count them. */
  'reports.view_totals',
  'audit_log.view',
  'users.manage',
  'settings.manage',
  'settings.view_history',
]);
export type Permission = z.infer<typeof Permission>;

/**
 * The access table. A role can do what is listed here and nothing else, so a new role starts
 * with an empty list.
 *
 * The table's "During Session" is `sessions.run`: the name search of check-in belongs to a Session
 * and answers with a name, Member Number and Section. It does not open the register.
 */
export const permissionsOf: Record<Role, readonly Permission[]> = {
  system_administrator: [
    'basic_details.view',
    'users.manage',
    'settings.manage',
    'settings.view_history',
  ],
  records_officer: [
    'basic_details.view',
    'basic_details.edit',
    'personal_details.view',
    'personal_details.edit',
    'people.register',
    'duplicates.resolve',
    'import.upload',
    'import.commit',
    'follow_up.turned_18',
    'follow_up.ages',
    'follow_up.guardians',
    'cards.manage',
    'reports.view',
    'reports.view_totals',
  ],
  hr_officer: [
    'basic_details.view',
    'basic_details.edit',
    'personal_details.view',
    'personal_details.edit',
    'spiritual_details.view',
    'spiritual_details.edit',
    'decision_details.view',
    'people.register',
    'departures.record',
    'import.upload',
    'follow_up.ages',
    'follow_up.guardians',
    'follow_up.probations',
    'cards.manage',
    'programs.manage',
    'sessions.run',
    'attendance.correct',
    'reports.view',
    'reports.view_totals',
  ],
  hr_head: [
    'basic_details.view',
    'personal_details.view',
    'spiritual_details.view',
    'decision_details.view',
    'decisions.record',
    'memberships.correct',
    'follow_up.sections',
    'follow_up.old_dates',
    'reports.view',
    'reports.view_totals',
  ],
  attendance_operator: ['sessions.run'],
  section_head: [
    'basic_details.view',
    'personal_details.view',
    'sessions.run',
    'reports.view',
    'reports.view_totals',
  ],
  auditor: ['reports.view_totals', 'audit_log.view', 'settings.view_history'],
};

/** Whether a grant of the role is limited to one Section. */
export const sectionScopeOf: Record<Role, 'required' | 'possible' | 'none'> = {
  system_administrator: 'none',
  records_officer: 'possible',
  hr_officer: 'possible',
  hr_head: 'possible',
  attendance_operator: 'possible',
  section_head: 'required',
  auditor: 'none',
};

/** What a user may do, combined from all the roles they hold today. */
export class Access {
  readonly #grants: readonly Pick<RoleGrant, 'role' | 'sectionId'>[];

  constructor(grants: readonly Pick<RoleGrant, 'role' | 'sectionId'>[]) {
    this.#grants = grants;
  }

  /** The Sections in which the user has the permission: a list, possibly empty, or all of them. */
  sections(permission: Permission): 'all' | string[] {
    const sections = new Set<string>();
    for (const { role, sectionId } of this.#grants) {
      if (!permissionsOf[role].includes(permission)) continue;
      if (sectionId) sections.add(sectionId);
      else if (sectionScopeOf[role] !== 'required') return 'all';
    }
    return [...sections];
  }

  /** What was allowed `before` and is not any more, or in fewer Sections. */
  lostSince(before: Access): Permission[] {
    return Permission.options.filter((permission) => {
      const [then, now] = [before.sections(permission), this.sections(permission)];
      if (now === 'all') return false;
      return then === 'all' || then.some((id) => !now.includes(id));
    });
  }

  /**
   * Without `within`: whether the user has the permission for the whole school. With it: whether
   * they have it for something in that Section, where null means it belongs to no Section.
   */
  may(permission: Permission, within?: { sectionId: string | null }): boolean {
    const sections = this.sections(permission);
    if (sections === 'all') return true;
    return within?.sectionId != null && sections.includes(within.sectionId);
  }

  /** Whether the user has the permission in at least one Section. */
  mayAnywhere(permission: Permission): boolean {
    return this.sections(permission).length > 0;
  }
}

export type FieldGroup = 'personal_details' | 'spiritual_details' | 'decision_details';

const fieldGroups = new WeakMap<ZodType, FieldGroup>();

/**
 * Marks a field of a response as belonging to a restricted field group, and so optional. The API
 * leaves it out for users without `<group>.view` in the Section of the object that has the field.
 */
export function inFieldGroup<T extends ZodType>(group: FieldGroup, schema: T) {
  // Marks a copy, because other contracts may use the same schema for something else. Marked inside
  // and out: a copy of the optional schema still leads to the mark within it.
  const marked = schema.clone();
  const field = marked.optional();
  fieldGroups.set(marked, group);
  fieldGroups.set(field, group);
  return field;
}

export function fieldGroupOf(schema: ZodType): FieldGroup | undefined {
  return fieldGroups.get(schema);
}
