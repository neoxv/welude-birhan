import type { FormToFile } from './memberships.ts';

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
