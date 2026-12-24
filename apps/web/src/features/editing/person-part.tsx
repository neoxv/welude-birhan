import { DetailsToEdit } from '@wbssms/shared/editing';
import type { PersonProfile } from '@wbssms/shared/people';
import type { ReactNode } from 'react';
import { useAccess } from '../identity/session.ts';
import { EditablePart, type Part } from './editable-part.tsx';
import { ContactInputs, OverviewInputs, WorkInputs } from './inputs.tsx';

const parts = {
  overview: {
    title: 'editing:editOverview',
    fields: [
      ...(['givenName', 'fatherName', 'grandfatherName'] as const),
      ...(['gender', 'birthDate', 'baptismalName', 'placeOfBirth'] as const),
    ],
    inputs: OverviewInputs,
  },
  contact: {
    title: 'editing:editContact',
    fields: [
      ...(['phones', 'subCity', 'woreda', 'kebele', 'houseNumber', 'landmark'] as const),
      'emergencyContact',
    ],
    inputs: ContactInputs,
  },
  work: {
    title: 'editing:editWork',
    fields: ['educationLevelId', 'fieldOfStudy', 'occupationId', 'employmentId', 'skillIds'],
    inputs: WorkInputs,
  },
} satisfies Record<string, Part>;

interface Props {
  person: PersonProfile;
  part: keyof typeof parts;
  children: ReactNode;
}

/** A part of the details in the profile, which Records and HR Officers can change there. */
export function PersonPart({ person, part, children }: Props) {
  const access = useAccess();
  return (
    <EditablePart
      part={parts[part]}
      path={`/people/${person.id}/details`}
      schema={DetailsToEdit}
      mayEdit={access.may('personal_details.edit', person)}
    >
      {children}
    </EditablePart>
  );
}
