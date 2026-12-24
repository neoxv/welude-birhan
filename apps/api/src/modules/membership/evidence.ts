import type { FormToFile } from './memberships.ts';
import type { form as formTable } from './tables.ts';

/** What a Form says, in the columns of its row. */
export function evidenceIn(form: FormToFile) {
  const transfer = form.type === 'temporary' && form.basis === 'transfer' ? form : undefined;
  const permanent = form.type === 'permanent' ? form : undefined;
  return {
    completionVerified: 'completionVerified' in form ? form.completionVerified : null,
    formerSchool: transfer?.formerSchool ?? null,
    letterReference: transfer?.letterReference ?? null,
    believerDeclared: permanent?.believerDeclared ?? null,
    bylawsAccepted: permanent?.bylawsAccepted ?? null,
    churchEducation: permanent?.clergy?.churchEducation ?? null,
    decisionReference: form.type === 'honorary' ? form.decisionReference : null,
  };
}

/** The Form that such a row is about. The old paper ID is not a part of it, but of the Membership. */
export function formIn(row: typeof formTable.$inferSelect): FormToFile {
  const { type, churchEducation } = row;
  const oldPaperId = null;
  const completionVerified = row.completionVerified ?? false;
  switch (type) {
    case 'child':
      return { type, oldPaperId };
    case 'temporary':
      return row.formerSchool
        ? {
            ...{ type, basis: 'transfer', formerSchool: row.formerSchool, oldPaperId },
            letterReference: row.letterReference!,
          }
        : { type, basis: 'first_semester', completionVerified, oldPaperId };
    case 'permanent':
      return {
        ...{ type, completionVerified, believerDeclared: true, bylawsAccepted: true, oldPaperId },
        clergy: churchEducation ? { churchEducation } : null,
      };
    case 'honorary':
      return { type, decisionReference: row.decisionReference!, oldPaperId };
  }
}
