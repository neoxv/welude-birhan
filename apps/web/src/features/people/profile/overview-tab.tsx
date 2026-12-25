import type { PersonProfile } from '@wbssms/shared/people';
import { ageOn } from '@wbssms/shared/calendar';
import { useTranslation } from 'react-i18next';
import { useDates } from '../../../dates.ts';
import { Facts } from '../../../ui/facts.tsx';
import { PersonPart } from '../../editing/person-part.tsx';
import { useAccess } from '../../identity/session.ts';
import { Origins } from '../../import/origins.tsx';
import { useSectionNames } from '../people.ts';
import { Recorded } from './recorded.tsx';

export function OverviewTab({ person }: { person: PersonProfile }) {
  const { t } = useTranslation();
  const { showDate, today } = useDates();
  const sectionName = useSectionNames();
  const { sectionId, isLearner, personal } = person;
  const noSection = isLearner ? t('people:section.none') : t('people:section.notNeeded');
  const { birthDate } = personal ?? {};
  const mayImport = useAccess().may('import.upload');

  return (
    <PersonPart person={person} part="overview">
      <Facts
        framed
        facts={[
          [t('people:fields.givenName'), person.givenName],
          [t('people:fields.fatherName'), person.fatherName],
          [t('people:fields.grandfatherName'), person.grandfatherName],
          [t('people:fields.sectionId'), sectionId ? sectionName(sectionId) : noSection],
          personal && [
            t('people:fields.gender'),
            <Recorded>{personal.gender && t(`people:genders.${personal.gender}`)}</Recorded>,
          ],
          personal && [
            t('people:fields.birthDate'),
            <Recorded>{birthDate && showDate(birthDate)}</Recorded>,
          ],
          birthDate && [t('people:fields.age'), ageOn(birthDate.date, today)],
          personal && [
            t('people:fields.baptismalName'),
            <Recorded>{personal.baptismalName}</Recorded>,
          ],
          personal && [
            t('people:fields.placeOfBirth'),
            <Recorded>{personal.placeOfBirth}</Recorded>,
          ],
        ]}
      />
      {mayImport && <Origins personId={person.id} />}
    </PersonPart>
  );
}
